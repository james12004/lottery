#!/usr/bin/env python3
"""在測試集上比較舊權重與新權重（以前端實際公式計算）。

用法（在 repo 根目錄執行）：
    python backend/evaluate_weights.py \
        --test backend/historical_features_test.csv \
        --old-weights backend/model_weights.json \
        --new-weights /tmp/refit_weights.json

比較方式（與原始權重的指標不可直接比，測試集不同）：
  * 舊模型：前端公式＋舊權重、無校準。
  * 新模型（無校準）：前端公式＋新權重。
  * 新模型（有校準）：前端公式＋新權重＋權重檔裡的 Platt 校準。
  * 診斷欄：直接用邏輯斯迴歸線性預測（sigmoid）算出的機率——
    train.py 的 --refit-weights 內部驗證用的是這個，與前端公式不同，
    兩者數字不可混為一談。

前端公式（src/lib/probability/situationalModel.ts）：
  spread = netDiff * netRatingWeight
         + (homeCourtAdvantage + altitudeBonus)
         + (homeB2BPenalty if homeB2B else 0) - (awayB2BPenalty if awayB2B else 0)
         + momentumDiff * momentumWeight
         + clamp(efgDiff * efgWeight + tovDiff * 0.14 + orbDiff * 0.08
                 + ftrDiff * 0.05, -2.5, 2.5)
  p = Phi(spread / gameStdDev)，再套用 Platt 校準（若有）。
其中 netDiff 已乘上節奏係數、momentumDiff 是近 10 場勝率差、
efgDiff 單位為百分點；tovDiff = 客隊失誤率 - 主隊失誤率，
orbDiff = 主隊進攻籃板率 - 客隊，ftrDiff = 主隊罰球率 - 客隊。
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import sys

ALTITUDE_BONUS = {"DEN": 1.0, "UTA": 0.5}


def norm_cdf(x: float) -> float:
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def clamp(p: float, lo: float = 0.005, hi: float = 0.995) -> float:
    return min(hi, max(lo, p))


def sigmoid(z: float) -> float:
    if z >= 0:
        return 1.0 / (1.0 + math.exp(-z))
    e = math.exp(z)
    return e / (1.0 + e)


def frontend_prob(row: dict, weights: dict, calibration: dict | None) -> float:
    w = weights
    spread = (
        float(row["netDiff"]) * w["netRatingWeight"]
        + (w["homeCourtAdvantage"] + ALTITUDE_BONUS.get(row["homeTeam"], 0.0))
        + (w["homeB2BPenalty"] if int(row["homeB2B"]) else 0.0)
        - (w["awayB2BPenalty"] if int(row["awayB2B"]) else 0.0)
        + float(row["momentumDiff"]) * w["momentumWeight"]
        + max(-2.5, min(2.5, (
            float(row["efgDiff"]) * w["efgWeight"]
            + (float(row["awayTov"]) - float(row["homeTov"])) * 0.14
            + (float(row["homeOrb"]) - float(row["awayOrb"])) * 0.08
            + (float(row["homeFtr"]) - float(row["awayFtr"])) * 0.05
        )))
    )
    p = clamp(norm_cdf(spread / w["gameStdDev"]))
    if calibration:
        logit = math.log(p / (1 - p))
        p = clamp(sigmoid(calibration["a"] + calibration["b"] * logit), 0.005, 0.995)
    return p


def logistic_prob(row: dict, weights: dict) -> float:
    z = (
        weights["homeCourtAdvantage"]
        + weights["netRatingWeight"] * float(row["netDiff"])
        + weights["homeB2BPenalty"] * int(row["homeB2B"])
        + weights["awayB2BPenalty"] * int(row["awayB2B"])
        + weights["momentumWeight"] * float(row["momentumDiff"])
        + weights["efgWeight"] * float(row["efgDiff"])
    )
    return clamp(sigmoid(z))


def metrics(rows: list[dict], probs: list[float]) -> dict:
    n = len(rows)
    correct = sum(1 for r, p in zip(rows, probs) if (p >= 0.5) == bool(int(r["actualHomeWin"])))
    brier = sum((min(0.999, max(0.001, p)) - int(r["actualHomeWin"])) ** 2 for r, p in zip(rows, probs)) / n
    logloss = sum(
        -(int(r["actualHomeWin"]) * math.log(min(0.999, max(0.001, p)))
          + (1 - int(r["actualHomeWin"])) * math.log(1 - min(0.999, max(0.001, p))))
        for r, p in zip(rows, probs)
    ) / n
    # ECE：10 個等寬區間。
    ece = 0.0
    for lo in [i / 10 for i in range(10)]:
        bucket = [(r, p) for r, p in zip(rows, probs) if lo <= p < lo + 0.1 or (lo == 0.9 and p == 1.0)]
        if bucket:
            ece += abs(sum(p for _, p in bucket) / len(bucket)
                       - sum(int(r["actualHomeWin"]) for r, _ in bucket) / len(bucket)) * len(bucket) / n
    return {
        "n": n, "accuracy": round(correct / n, 4),
        "brierScore": round(brier, 4), "logLoss": round(logloss, 4),
        "ece": round(ece, 4),
    }


def load_weights(path: str) -> tuple[dict, dict | None]:
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    return data["weights"], data.get("calibration")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="比較舊權重與新權重（前端公式）")
    parser.add_argument("--test", required=True, help="測試集特徵 CSV")
    parser.add_argument("--old-weights", required=True, help="舊權重檔（model_weights.json）")
    parser.add_argument("--new-weights", required=True, help="新權重檔（train.py 產出）")
    args = parser.parse_args(argv)

    with open(args.test, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    old_w, _ = load_weights(args.old_weights)
    new_w, new_cal = load_weights(args.new_weights)

    results = {}
    results["old_frontend"] = metrics(
        rows, [frontend_prob(r, old_w, None) for r in rows])
    results["new_frontend_no_cal"] = metrics(
        rows, [frontend_prob(r, new_w, None) for r in rows])
    results["new_frontend_with_cal"] = metrics(
        rows, [frontend_prob(r, new_w, new_cal) for r in rows])
    results["new_logistic_diagnostic"] = metrics(
        rows, [logistic_prob(r, new_w) for r in rows])
    # 驗證 CSV 裡的舊模型機率與前端公式重算一致（誤差應 < 0.01）。
    stored = [float(r["predictedHomeWinProb"]) for r in rows]
    recomputed = [frontend_prob(r, old_w, None) for r in rows]
    max_diff = max(abs(a - b) for a, b in zip(stored, recomputed))
    print(f"測試集：{len(rows)} 場（{args.test}）")
    print(f"舊模型機率重算一致性：最大誤差 {max_diff:.4f}")
    print()
    print(f"{'模型':<28}{'場數':>6}{'準確率':>8}{'Brier':>8}{'logLoss':>9}{'ECE':>7}")
    for name, m in results.items():
        print(f"{name:<28}{m['n']:>6}{m['accuracy']:>8}{m['brierScore']:>8}{m['logLoss']:>9}{m['ece']:>7}")
    print()
    adopt = (
        results["new_frontend_with_cal"]["brierScore"] < results["old_frontend"]["brierScore"]
        and results["new_frontend_with_cal"]["logLoss"] < results["old_frontend"]["logLoss"]
    )
    print("採用門檻（Brier 與 logLoss 兩項都優於舊模型）："
          + ("通過，建議採用" if adopt else "未通過，建議不採用"))
    print(json.dumps(results, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
