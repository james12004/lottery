#!/usr/bin/env python3
"""用累積的預測紀錄校準 / 重訓 NBA 勝率模型。

只用 Python 標準函式庫，不需額外安裝套件。

用法（在 repo 根目錄執行）：
    # 1. 先在 App 的「預測紀錄」頁按「匯出 JSON（給 train.py）」
    # 2. 再跑訓練：
    python3 backend/train.py --input predictions-history.json --output backend/model_weights.json
    python3 backend/train.py --input predictions-history.json --dry-run   # 只看結果，不寫檔
    python3 backend/train.py --input data.csv --refit-weights             # 完整重訓權重（需要夠多資料與特徵欄位）

    # --output 指到還不存在的檔案時（例如 /tmp/refit_weights.json），
    # 舊權重與中繼資料（seasons、totalGames、recentBacktest 等）會取自
    # backend/model_weights.json 當底，寫出的檔案不會缺欄位，
    # 舊權重對照與 validationComparison 也照常產生。

預設行為是「校準」而非「重訓」：
  用已結算的比賽，學一個 Platt scaling 校準（a + b * logit(p)），
  修正模型「太過自信 / 太過保守」的問題，原始權重完全不動。
  校準結果寫進 model_weights.json 的 `calibration` 欄位，前端下次開啟
  就會自動套用。

--refit-weights 才是真的重訓權重：用 probit 迴歸重新估計
  homeCourtAdvantage / netRatingWeight / homeB2BPenalty /
  awayB2BPenalty / momentumWeight / efgWeight。
  它需要 CSV 提供特徵欄位（見下方 FEATURE_COLUMNS），而且
  至少 50 場已結算比賽；資料不夠時會明確拒絕並改做校準，
  絕不會拿幾場比賽假裝重訓出新權重。

  為什麼是 probit 而不是邏輯斯迴歸：前端勝率公式是
  p = Φ(spread / gameStdDev)，probit 係數是 z-score 單位，
  乘上 gameStdDev 就是分數尺度的權重，可直接存進權重檔。
  舊版用邏輯斯迴歸（log-odds 係數）直接存檔，尺度差了約 6.76 倍，
  而且 awayB2B 的符號與前端公式相反（前端是減 awayB2BPenalty，
  舊版卻是加係數），重訓出的權重不能直接用。

輸入格式：
  (a) JSON：App「預測紀錄」頁匯出的檔案（{version, records: [...]} 或純陣列），
      或 model_weights.json 的 recentBacktest 陣列。
  (b) CSV：欄位 date,awayTeam,homeTeam,predictedHomeWinProb,actualHomeWin，
      actualHomeWin 可填 1/0、true/false、yes/no；可加 awayPts/homePts、
      projectedSpread，以及 --refit-weights 用的特徵欄位。

誠實提醒：repo 裡沒有原始 2701 場比賽的逐場資料，只有 10 場回測。
  backend/sample_training_data.csv 就是那 10 場，僅供測試腳本能不能跑，
  10 場比賽遠遠不夠真正重訓或校準——跑出來的數字看看就好。
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import os
import sys
import tempfile
from datetime import datetime, timezone

MIN_GAMES_WARNING = 20
MIN_GAMES_REFIT = 50

# --refit-weights 需要的特徵欄位（CSV 欄位名）。
# netDiff：主隊 Net Rating 減客隊（已乘上節奏係數，單位：分）
# homeB2B / awayB2B：1 = 背靠背，0 = 否
# momentumDiff：主隊近 10 場勝率減客隊（-1 ~ 1）
# efgDiff：主隊 eFG% 減客隊（百分點）
FEATURE_COLUMNS = ["netDiff", "homeB2B", "awayB2B", "momentumDiff", "efgDiff"]
WEIGHT_KEYS = [
    "homeCourtAdvantage",
    "netRatingWeight",
    "homeB2BPenalty",
    "awayB2BPenalty",
    "momentumWeight",
    "efgWeight",
]


def parse_bool(value: object) -> bool | None:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    if isinstance(value, str):
        v = value.strip().lower()
        if v in ("1", "true", "yes", "y", "t"):
            return True
        if v in ("0", "false", "no", "n", "f"):
            return False
    return None


def to_float(value: object) -> float | None:
    try:
        if value is None or value == "":
            return None
        f = float(value)  # type: ignore[arg-type]
        return f if math.isfinite(f) else None
    except (TypeError, ValueError):
        return None


def load_rows(path: str) -> list[dict]:
    """讀 JSON 或 CSV，統一成 {p, y, features} 的列。"""
    if not os.path.exists(path):
        raise SystemExit(f"找不到輸入檔：{path}\n請先在 App「預測紀錄」頁匯出 JSON，或準備 CSV。")
    rows: list[dict] = []
    if path.lower().endswith(".json"):
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        items = data if isinstance(data, list) else data.get("records") or data.get("recentBacktest") or []
        for item in items:
            if not isinstance(item, dict):
                continue
            p = to_float(item.get("predictedHomeWinProb"))
            y = parse_bool(item.get("actualHomeWin"))
            if p is None or y is None:
                continue
            row: dict = {"p": p, "y": 1 if y else 0}
            for key in ("date", "awayTeam", "homeTeam", "projectedSpread"):
                if item.get(key) is not None:
                    row[key] = item[key]
            # 特徵欄位可能在頂層，也可能包在 features 物件裡
            #（App 匯出的 JSON 是後者：features: {netDiff, ...}）。
            nested = item.get("features") if isinstance(item.get("features"), dict) else {}
            for col in FEATURE_COLUMNS:
                v = to_float(item.get(col))
                if v is None:
                    v = to_float(nested.get(col))
                if v is not None:
                    row[col] = v
            rows.append(row)
        return rows
    # CSV
    with open(path, encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        if reader.fieldnames is None:
            raise SystemExit(f"CSV 沒有標頭列：{path}")
        for item in reader:
            p = to_float(item.get("predictedHomeWinProb"))
            y = parse_bool(item.get("actualHomeWin"))
            if p is None or y is None:
                continue
            row = {"p": p, "y": 1 if y else 0}
            for key in ("date", "awayTeam", "homeTeam", "projectedSpread"):
                if item.get(key) not in (None, ""):
                    row[key] = item[key]
            for col in FEATURE_COLUMNS:
                v = to_float(item.get(col))
                if v is not None:
                    row[col] = v
            rows.append(row)
    return rows


def clamp_prob(p: float) -> float:
    return min(0.999, max(0.001, p))


def metrics(rows: list[dict], probs: list[float] | None = None) -> dict:
    """準確率 / Brier / logLoss。probs 不給時用 rows 的原始預測機率。"""
    if not rows:
        return {"n": 0, "accuracy": None, "brierScore": None, "logLoss": None}
    ps = probs if probs is not None else [r["p"] for r in rows]
    correct = sum(1 for r, p in zip(rows, ps) if (p >= 0.5) == bool(r["y"]))
    brier = sum((clamp_prob(p) - r["y"]) ** 2 for r, p in zip(rows, ps)) / len(rows)
    logloss = sum(
        -(
            r["y"] * math.log(clamp_prob(p))
            + (1 - r["y"]) * math.log(1 - clamp_prob(p))
        )
        for r, p in zip(rows, ps)
    ) / len(rows)
    return {
        "n": len(rows),
        "accuracy": round(correct / len(rows), 4),
        "brierScore": round(brier, 4),
        "logLoss": round(logloss, 4),
    }


def sigmoid(z: float) -> float:
    if z >= 0:
        return 1.0 / (1.0 + math.exp(-z))
    e = math.exp(z)
    return e / (1.0 + e)


def fit_logistic(
    xs: list[list[float]], ys: list[int], lr: float = 0.1, iters: int = 2000
) -> list[float]:
    """標準函式庫邏輯斯迴歸（梯度下降，特徵先標準化再換算回來）。

    xs 每一列的第一個元素必須是 1（截距）。回傳原始尺度的係數。
    """
    n = len(xs)
    dim = len(xs[0])
    means = [sum(x[j] for x in xs) / n for j in range(1, dim)]
    stds = [
        (sum((x[j] - means[j - 1]) ** 2 for x in xs) / n) ** 0.5 or 1.0
        for j in range(1, dim)
    ]
    zs = [
        [1.0] + [(x[j] - means[j - 1]) / stds[j - 1] for j in range(1, dim)]
        for x in xs
    ]
    beta = [0.0] * dim
    for _ in range(iters):
        grads = [0.0] * dim
        for z, y in zip(zs, ys):
            pred = sigmoid(sum(b * v for b, v in zip(beta, z)))
            err = pred - y
            for j in range(dim):
                grads[j] += err * z[j]
        for j in range(dim):
            beta[j] -= lr * grads[j] / n
    # 換算回原始尺度：coef_j = beta_j / std_j；
    # 截距 = beta_0 - sum(beta_j * mean_j / std_j)
    coef = [beta[0] - sum(beta[j] * means[j - 1] / stds[j - 1] for j in range(1, dim))]
    coef += [beta[j] / stds[j - 1] for j in range(1, dim)]
    return coef


def norm_cdf(x: float) -> float:
    """標準常態累積分布函數 Φ（前端 normalCDF 的 Python 版）。"""
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def norm_pdf(x: float) -> float:
    """標準常態機率密度函數 φ。"""
    return math.exp(-0.5 * x * x) / math.sqrt(2.0 * math.pi)


def fit_probit(
    xs: list[list[float]],
    ys: list[int],
    lr: float = 0.1,
    iters: int = 3000,
    sample_weights: list[float] | None = None,
) -> list[float]:
    """標準函式庫 probit 迴歸（梯度下降，特徵先標準化再換算回來）。

    模型：P(y=1) = Φ(x·β)，β 是 z-score 單位的係數。
    前端勝率公式也是 probit：p = Φ(spread / gameStdDev)，
    所以 β × gameStdDev 就是分數尺度的權重，可直接存進權重檔，
    不需要邏輯斯 log-odds 與 probit 之間的經驗換算係數（約 6.76 倍）。
    fit_logistic 仍保留給 Platt scaling 用（Platt 本來就是 logit 尺度）。

    sample_weights（選填）：每場比賽的加權權重（例如時間衰減加權時，
    越新的比賽權重越高）。不給時全部等權重。
    xs 每一列的第一個元素必須是 1（截距）。回傳原始尺度的係數。
    """
    n = len(xs)
    dim = len(xs[0])
    ws = sample_weights if sample_weights is not None else [1.0] * n
    w_sum = sum(ws) or 1.0
    means = [sum(ws[i] * xs[i][j] for i in range(n)) / w_sum for j in range(1, dim)]
    stds = [
        (sum(ws[i] * (xs[i][j] - means[j - 1]) ** 2 for i in range(n)) / w_sum) ** 0.5 or 1.0
        for j in range(1, dim)
    ]
    zs = [
        [1.0] + [(x[j] - means[j - 1]) / stds[j - 1] for j in range(1, dim)]
        for x in xs
    ]
    beta = [0.0] * dim
    for _ in range(iters):
        grads = [0.0] * dim
        for z, y, w in zip(zs, ys, ws):
            eta = min(10.0, max(-10.0, sum(b * v for b, v in zip(beta, z))))
            phi = norm_pdf(eta)
            cdf = min(1.0 - 1e-10, max(1e-10, norm_cdf(eta)))
            # 負對數似然對 η 的導數：y=1 時 -φ/Φ，y=0 時 +φ/(1-Φ)。
            mills = phi / cdf if y else phi / (1.0 - cdf)
            err = -min(30.0, mills) if y else min(30.0, mills)
            for j in range(dim):
                grads[j] += w * err * z[j]
        for j in range(dim):
            beta[j] -= lr * grads[j] / w_sum
    # 換算回原始尺度：coef_j = beta_j / std_j；
    # 截距 = beta_0 - sum(beta_j * mean_j / std_j)
    coef = [beta[0] - sum(beta[j] * means[j - 1] / stds[j - 1] for j in range(1, dim))]
    coef += [beta[j] / stds[j - 1] for j in range(1, dim)]
    return coef


def frontend_prob_simple(row: dict, weights: dict) -> float:
    """前端勝率公式的簡化版（見 situationalModel.ts / evaluate_weights.py）。

    spread = netDiff*netRatingWeight + homeCourtAdvantage
           + homeB2BPenalty（主隊背靠背時）- awayB2BPenalty（客隊背靠背時）
           + momentumDiff*momentumWeight + efgDiff*efgWeight
    p = Φ(spread / gameStdDev)

    簡化之處：不含高原加成（DEN/UTA）與四因子 tov／orb／ftr 項，
    efg 項也不做前端的 ±2.5 clamp，因為 CSV 沒有這些欄位；
    efg 權重受前端 clamp 影響，僅為近似。
    """
    w = weights
    spread = (
        float(row["netDiff"]) * w["netRatingWeight"]
        + w["homeCourtAdvantage"]
        + (w["homeB2BPenalty"] if int(row["homeB2B"]) else 0.0)
        - (w["awayB2BPenalty"] if int(row["awayB2B"]) else 0.0)
        + float(row["momentumDiff"]) * w["momentumWeight"]
        + float(row["efgDiff"]) * w["efgWeight"]
    )
    return min(0.995, max(0.005, norm_cdf(spread / w["gameStdDev"])))


def fit_platt(rows: list[dict]) -> tuple[float, float]:
    """Platt scaling：p_cal = sigmoid(a + b * logit(p))。"""
    xs = []
    ys = []
    for r in rows:
        p = clamp_prob(r["p"])
        xs.append([1.0, math.log(p / (1 - p))])
        ys.append(r["y"])
    a, b = fit_logistic(xs, ys, lr=0.05, iters=2000)
    return round(a, 4), round(b, 4)


def load_weights_file(path: str) -> dict:
    if not os.path.exists(path):
        return {"weights": {}}
    with open(path, encoding="utf-8") as f:
        return json.load(f)


# 預設權重檔：--output 還不存在時，舊權重與中繼資料的來源。
DEFAULT_WEIGHTS_PATH = "backend/model_weights.json"


def load_base_weights(output_path: str) -> tuple[dict, str]:
    """讀舊權重檔當底，回傳 (weights_data, 來源)。

    來源：
    - "output"：--output 指定的檔案存在，直接讀它（要更新的那份）。
    - "fallback"：--output 還不存在，改讀預設權重檔
      backend/model_weights.json，當舊權重對照與中繼資料的來源。
    - "empty"：兩個檔案都不存在，回傳空權重（舊權重對照無法列出）。

    舊版直接讀 --output：檔案不存在時回傳空 dict，
    舊權重對照印不出來，寫出的檔案也少了 seasons／totalGames／
    recentBacktest 等欄位；寫檔時以這份當底，中繼資料自然保留。
    """
    if os.path.exists(output_path):
        return load_weights_file(output_path), "output"
    if os.path.abspath(output_path) != os.path.abspath(DEFAULT_WEIGHTS_PATH) and os.path.exists(DEFAULT_WEIGHTS_PATH):
        return load_weights_file(DEFAULT_WEIGHTS_PATH), "fallback"
    return {"weights": {}}, "empty"


def atomic_write_json(path: str, data: dict) -> None:
    directory = os.path.dirname(os.path.abspath(path))
    fd, tmp = tempfile.mkstemp(prefix=".model_weights-", suffix=".tmp", dir=directory)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
            f.write("\n")
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="校準 / 重訓 NBA 勝率模型（標準函式庫 only）")
    parser.add_argument("--input", default="backend/predictions_history.json",
                        help="預測紀錄匯出檔（JSON 或 CSV），預設 backend/predictions_history.json")
    parser.add_argument("--output", default="backend/model_weights.json",
                        help="要更新的權重檔，預設 backend/model_weights.json")
    parser.add_argument("--dry-run", action="store_true", help="只印結果，不寫檔")
    parser.add_argument("--refit-weights", action="store_true",
                        help="完整重訓權重（需要特徵欄位與至少 50 場比賽）")
    parser.add_argument("--fit-iters", type=int, default=3000,
                        help="probit 迴歸的梯度下降次數，預設 3000；雲端小檢查可用小數字（如 100）驗證流程")
    parser.add_argument("--time-decay-half-life-days", type=float, default=None,
                        help="時間衰減加權的半衰期（天）：越新的比賽權重越高，權重 = 0.5^(天數/半衰期)；不給時全部等權重")
    parser.add_argument("--refit-variant", default="all-data",
                        help="重訓變體名稱，寫進權重檔的 refitVariant 欄位（例如 all-data / recent-two-seasons / time-decay），預設 all-data")
    parser.add_argument("--fit-on-all", action="store_true",
                        help="訓練用全部輸入比賽，不留內部驗證切分（採用判斷由 refit_cycle.py 在外部驗證窗上做）；不加時預設 80/20 切分")
    args = parser.parse_args(argv)

    in_abs = os.path.abspath(args.input)
    out_abs = os.path.abspath(args.output)
    if in_abs == out_abs:
        print("錯誤：輸入檔和輸出檔是同一個檔案，請分開指定（輸入是匯出的紀錄，輸出是權重檔）。")
        return 2

    rows = load_rows(args.input)
    if not rows:
        print(f"輸入檔裡沒有可用的已結算比賽：{args.input}")
        print("請確認檔案是 App「預測紀錄」頁匯出的 JSON，或有 predictedHomeWinProb / actualHomeWin 欄位的 CSV。")
        return 2
    print(f"讀入 {len(rows)} 場已結算比賽（來源：{args.input}）")
    if len(rows) < MIN_GAMES_WARNING:
        print(f"警告：只有 {len(rows)} 場，少於建議的 {MIN_GAMES_WARNING} 場。")
        print("下面的數字只能當作參考，千萬不要拿它當作正式重訓的依據；請先多累積幾週的預測紀錄。")

    before = metrics(rows)
    print(f"校準前：準確率 {before['accuracy']}，Brier {before['brierScore']}，logLoss {before['logLoss']}")

    # 舊權重檔：優先讀 --output 指定的檔案（要更新的那份）；
    # 若該檔還不存在（例如 --output 指到 /tmp/refit_weights.json），
    # 改讀預設權重檔 backend/model_weights.json 當舊權重與中繼資料來源，
    # 寫出的檔案才不會缺 seasons／totalGames／recentBacktest 等欄位，
    # 舊權重對照與 validationComparison 也才印得出來。
    weights_data, old_weights_source = load_base_weights(args.output)
    if old_weights_source == "fallback":
        print(f"輸出檔 {args.output} 還不存在，舊權重與中繼資料取自 {DEFAULT_WEIGHTS_PATH}。")
    now = datetime.now(timezone.utc).isoformat().replace("+00:00", "+00:00")
    refit_done = False

    if args.refit_weights:
        missing = [c for c in FEATURE_COLUMNS if not any(c in r for r in rows)]
        if len(rows) < MIN_GAMES_REFIT or missing:
            print("--refit-weights 無法執行：", end="")
            reasons = []
            if len(rows) < MIN_GAMES_REFIT:
                reasons.append(f"只有 {len(rows)} 場，需要至少 {MIN_GAMES_REFIT} 場")
            if missing:
                reasons.append(f"缺少特徵欄位：{', '.join(missing)}")
            print("；".join(reasons) + "。")
            print("改為只做 Platt scaling 校準（原始權重不動）。")
        else:
            ordered = sorted(rows, key=lambda r: str(r.get("date", "")))
            if args.fit_on_all:
                # 全部比賽都用來訓練（refit_cycle.py 會在外部驗證窗上做採用判斷）。
                train_rows, test_rows = ordered, []
            else:
                # 80/20 切分評估：前 80% 訓練，後 20% 驗證（依日期排序，避免未來資料洩漏）。
                split = max(1, int(len(ordered) * 0.8))
                train_rows, test_rows = ordered[:split], ordered[split:]
            # 設計矩陣用前端符號慣例：前端讓分 = ... + homeB2BPenalty*homeB2B
            # - awayB2BPenalty*awayB2B ...，所以 awayB2B 欄位取負號，
            # 擬合出的係數才能 1:1 對應權重檔欄位（見 situationalModel.ts）。
            # 舊版用 +awayB2B 欄位，存檔後前端會反向扣分，符號是錯的。
            xs = [
                [1.0, r["netDiff"], r["homeB2B"], -r["awayB2B"], r["momentumDiff"], r["efgDiff"]]
                for r in train_rows
            ]
            ys = [r["y"] for r in train_rows]
            std_dev = weights_data.get("weights", {}).get("gameStdDev", 11.5)
            # 時間衰減加權（選填）：以全部輸入比賽的最新日期為基準，
            # 權重 = 0.5^(天數/半衰期)，越新的比賽權重越高。
            sample_weights = None
            if args.time_decay_half_life_days:
                half_life = args.time_decay_half_life_days
                latest = None
                for r in rows:
                    d = str(r.get("date", ""))[:10]
                    if d and (latest is None or d > latest):
                        latest = d
                if latest:
                    latest_dt = datetime.strptime(latest, "%Y-%m-%d")
                    sample_weights = []
                    for r in train_rows:
                        d = str(r.get("date", ""))[:10]
                        try:
                            age_days = (latest_dt - datetime.strptime(d, "%Y-%m-%d")).days
                        except ValueError:
                            age_days = 0
                        sample_weights.append(0.5 ** (max(0, age_days) / half_life))
                    print(f"時間衰減加權：半衰期 {half_life} 天，"
                          f"最舊比賽權重 {min(sample_weights):.3f}，最新比賽權重 1.000。")
            z_coef = fit_probit(xs, ys, lr=0.1, iters=args.fit_iters,
                                sample_weights=sample_weights)
            # probit 係數是 z-score 單位，乘 gameStdDev 就是分數尺度權重。
            coef = [c * std_dev for c in z_coef]
            new_weights = {
                "homeCourtAdvantage": round(coef[0], 4),
                "netRatingWeight": round(coef[1], 4),
                "homeB2BPenalty": round(coef[2], 4),
                "awayB2BPenalty": round(coef[3], 4),
                "momentumWeight": round(coef[4], 4),
                "efgWeight": round(coef[5], 4),
                "gameStdDev": std_dev,
            }
            if args.fit_on_all:
                # 全部比賽都拿去訓練了，沒有內部驗證集：只印訓練集內部指標
                #（樣本內估計，偏樂觀，僅供參考），採用判斷交給 refit_cycle.py。
                in_sample_probs = [frontend_prob_simple(r, new_weights) for r in train_rows]
                test_m = metrics(train_rows, in_sample_probs)
                old_m = None
                adopt = None
                print(f"重訓完成（訓練 {len(train_rows)} 場，--fit-on-all，probit 迴歸）：")
                print(f"  新權重：{json.dumps(new_weights, ensure_ascii=False)}")
                print(f"  訓練集內部指標（樣本內估計，偏樂觀，僅供參考）：準確率 {test_m['accuracy']}，Brier {test_m['brierScore']}，logLoss {test_m['logLoss']}")
                print("  採用判斷不在這裡做：請由 refit_cycle.py 在外部驗證窗（最近 100 場）上對照。")
            else:
                # 驗證：用前端公式（簡化版）同時算舊權重與新權重，
                # 在同一個驗證切分上對照，避免只印新模型數字造成的誤導。
                test_probs_new = [frontend_prob_simple(r, new_weights) for r in test_rows]
                test_m = metrics(test_rows, test_probs_new)
                old_weights = weights_data.get("weights", {})
                old_m = None
                adopt = None
                if all(k in old_weights for k in WEIGHT_KEYS + ["gameStdDev"]):
                    test_probs_old = [frontend_prob_simple(r, old_weights) for r in test_rows]
                    old_m = metrics(test_rows, test_probs_old)
                    adopt = (
                        test_m["brierScore"] < old_m["brierScore"]
                        and test_m["logLoss"] < old_m["logLoss"]
                    )
                print(f"重訓完成（訓練 {len(train_rows)} 場，驗證 {len(test_rows)} 場，probit 迴歸）：")
                print(f"  新權重：{json.dumps(new_weights, ensure_ascii=False)}")
                if old_m is not None:
                    print(f"  驗證集（前端公式簡化版）：舊權重 準確率 {old_m['accuracy']}，Brier {old_m['brierScore']}，logLoss {old_m['logLoss']}")
                    print(f"  驗證集（前端公式簡化版）：新權重 準確率 {test_m['accuracy']}，Brier {test_m['brierScore']}，logLoss {test_m['logLoss']}")
                    print("  採用門檻（Brier 與 logLoss 兩項都優於舊權重）："
                          + ("通過，建議採用" if adopt else "未通過，建議不採用"))
                else:
                    print(f"  驗證集（前端公式簡化版）：新權重 準確率 {test_m['accuracy']}，Brier {test_m['brierScore']}，logLoss {test_m['logLoss']}")
                    print("  （舊權重檔缺少欄位，無法列出舊權重對照）")
            print("  注意：gameStdDev 不由 probit 迴歸估計，沿用舊值；"
                  "驗證用前端公式簡化版（不含高原加成與 tov／orb／ftr 項，efg 項不 clamp）。")
            weights_data["weights"] = new_weights
            weights_data["trainedAt"] = now
            # 持續學習的起始／新版基礎權重：標記訓練模式與版本，
            # 前端讀到 baseVersion 變化時會把線上 delta 歸零。
            weights_data["trainingMode"] = "continuous-learning-base-v1"
            weights_data["baseVersion"] = (
                "cl-base-" + datetime.now(timezone.utc).strftime("%Y-%m-%d")
            )
            weights_data["refitVariant"] = args.refit_variant
            weights_data["metrics"] = {
                "accuracy": test_m["accuracy"],
                "brierScore": test_m["brierScore"],
                "logLoss": test_m["logLoss"],
            }
            if args.fit_on_all:
                weights_data["metricsNote"] = (
                    f"在全部 {len(train_rows)} 場訓練集上的內部指標"
                    "（--fit-on-all，樣本內估計，偏樂觀，僅供參考）；"
                    "採用判斷由 refit_cycle.py 在外部驗證窗（最近 100 場）上做。"
                )
            else:
                weights_data["metricsNote"] = (
                    f"重訓後在 {len(test_rows)} 場驗證集上的指標（訓練集 {len(train_rows)} 場，"
                    "probit 迴歸，前端公式簡化版）；"
                    "原始 2701 場的指標請見 git 歷史。"
                )
            if old_m is not None:
                weights_data["validationComparison"] = {
                    "old": old_m,
                    "new": test_m,
                    "adoptRecommended": adopt,
                }
            weights_data["trainingDataGames"] = len(rows)
            refit_done = True

    # Platt scaling 校準（預設一定做；重訓後也再做一次校準）。
    a, b = fit_platt(rows)
    calibrated_probs = [sigmoid(a + b * math.log(clamp_prob(r["p"]) / (1 - clamp_prob(r["p"])))) for r in rows]
    after = metrics(rows, calibrated_probs)
    print(f"Platt scaling 校準參數：a={a}，b={b}（b>1 代表原模型太保守，b<1 代表太自信）")
    print(f"校準後（同一批 {len(rows)} 場，僅供參考，樂觀估計）：準確率 {after['accuracy']}，Brier {after['brierScore']}，logLoss {after['logLoss']}")
    if after["brierScore"] is not None and before["brierScore"] is not None and after["brierScore"] >= before["brierScore"]:
        print("提醒：校準後 Brier 沒有變好，代表這批資料不太需要校準，或資料太少；可以先不套用。")

    weights_data["calibration"] = {"a": a, "b": b}
    weights_data["calibratedAt"] = now
    weights_data["calibrationMetrics"] = {"before": before, "after": after}
    weights_data["calibrationGames"] = len(rows)
    weights_data["calibrationSource"] = os.path.basename(args.input)
    if not refit_done:
        print("原始權重未變動，只新增 / 更新 calibration 欄位。")

    if args.dry_run:
        print("--dry-run：沒有寫入任何檔案。")
        return 0

    atomic_write_json(args.output, weights_data)
    print(f"已寫入：{args.output}")
    print("下一步：同步權重到前端：cp backend/model_weights.json src/data/model_weights.json")
    print("再跑 npm run build 與 npm run test 確認。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
