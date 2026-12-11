#!/usr/bin/env python3
"""新勝率模型：訓練 + 考試（大改計畫模型第 3+4 步）。

規格（使用者已確認）：
- 資料：backend/historical_features_all.csv（2802 場，照時間排）。
- 切分：前 2460 場訓練、後 342 場考試。考試資料訓練時完全不看，
  也不用來挑任何參數；考試只考一次。
- 勝率模型：邏輯迴歸。因素：主場（截距）、netDiff、homeB2B、
  awayB2B、momentumDiff、efgDiff。
- 分差模型：線性迴歸（ridge），用因素的「差」估實際分差（主隊得分-客隊得分）。
- 總分模型：線性迴歸（ridge），用兩隊節奏、投籃效率等的「和」估實際總分。
- 因素先標準化（平均與標準差只用訓練資料算）。
- L2 正則化強度只用訓練資料內部挑：時間序 expanding-window 驗證
  （先用前段訓練、驗證緊接著的下一段，逐步擴大），絕不看考試集。
- 考試做完後，用全部 2802 場重訓正式模型，權重存 weights.json，
  考試報告寫 EXAM_REPORT.md（都在本檔案同目錄）。

只用 Python 標準函式庫，不需安裝任何套件。
Windows 用法（在 repo 根目錄）：python model\\train.py
"""

import csv
import json
import math
import sys
from datetime import date
from pathlib import Path

# ---------------------------------------------------------------- 設定

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent
DEFAULT_DATA = REPO_ROOT / "backend" / "historical_features_all.csv"

TRAIN_GAMES = 2460          # 前 2460 場訓練，其餘（342 場）考試
WIN_FEATURES = ["netDiff", "homeB2B", "awayB2B", "momentumDiff", "efgDiff"]
MARGIN_FEATURES = ["netDiff", "homeB2B", "awayB2B", "momentumDiff", "efgDiff"]
# 總分用兩隊的「和」：節奏、投籃效率、失誤、進攻籃板、罰球率
TOTAL_SUM_PAIRS = [
    ("paceSum", "homePace", "awayPace"),
    ("efgSum", "homeEfg", "awayEfg"),
    ("tovSum", "homeTov", "awayTov"),
    ("orbSum", "homeOrb", "awayOrb"),
    ("ftrSum", "homeFtr", "awayFtr"),
]
TOTAL_FEATURES = [name for name, _, _ in TOTAL_SUM_PAIRS]

# L2 正則化強度候選。目標函數 = 損失總和 + (lambda/2) * sum(w^2)，截距不罰。
LOGISTIC_LAMBDAS = [0.0, 0.1, 0.3, 1.0, 3.0, 10.0, 30.0, 100.0]
RIDGE_LAMBDAS = [0.0, 0.1, 0.3, 1.0, 3.0, 10.0, 30.0, 100.0, 300.0, 1000.0]


# ---------------------------------------------------------------- 資料

def load_games(path):
    with open(path, newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    games = []
    for r in rows:
        g = {"date": r["date"], "awayTeam": r["awayTeam"], "homeTeam": r["homeTeam"]}
        for name in WIN_FEATURES:
            g[name] = float(r[name])
        for name, home_col, away_col in TOTAL_SUM_PAIRS:
            g[name] = float(r[home_col]) + float(r[away_col])
        g["homeWin"] = int(r["actualHomeWin"])
        g["margin"] = float(r["homePts"]) - float(r["awayPts"])
        g["total"] = float(r["homePts"]) + float(r["awayPts"])
        games.append(g)
    return games


def check_data(games):
    dates = [g["date"] for g in games]
    assert dates == sorted(dates), "資料不是照時間排"
    assert len(games) > TRAIN_GAMES, "場數不足"
    exam = games[TRAIN_GAMES:]
    print(f"資料共 {len(games)} 場，{dates[0]} ~ {dates[-1]}，照時間排序確認。")
    print(f"訓練 {TRAIN_GAMES} 場（{dates[0]} ~ {dates[TRAIN_GAMES - 1]}），"
          f"考試 {len(exam)} 場（{exam[0]['date']} ~ {exam[-1]['date']}）。")
    print("考試最後 6 場：" + "、".join(
        f"{g['date']} {g['awayTeam']}@{g['homeTeam']}" for g in exam[-6:]))


# ---------------------------------------------------------------- 基本數學

def solve_linear(a, b):
    """高斯消去法解 a x = b（a 為方陣）。"""
    n = len(b)
    m = [row[:] + [b[i]] for i, row in enumerate(a)]
    for col in range(n):
        pivot = max(range(col, n), key=lambda r: abs(m[r][col]))
        if abs(m[pivot][col]) < 1e-12:
            raise ValueError("矩陣奇異，無法求解")
        m[col], m[pivot] = m[pivot], m[col]
        for r in range(n):
            if r != col:
                factor = m[r][col] / m[col][col]
                for c in range(col, n + 1):
                    m[r][c] -= factor * m[col][c]
    return [m[i][n] / m[i][i] for i in range(n)]


def sigmoid(z):
    if z >= 0:
        return 1.0 / (1.0 + math.exp(-z))
    e = math.exp(z)
    return e / (1.0 + e)


def standardize_params(games, features):
    means, stds = {}, {}
    for name in features:
        vals = [g[name] for g in games]
        mean = sum(vals) / len(vals)
        var = sum((v - mean) ** 2 for v in vals) / len(vals)
        means[name] = mean
        stds[name] = math.sqrt(var) if var > 0 else 1.0
    return means, stds


def design_row(game, features, means, stds):
    """[1, 標準化後的因素...]，第一項是截距（主場優勢）。"""
    return [1.0] + [(game[name] - means[name]) / stds[name] for name in features]


# ---------------------------------------------------------------- 模型

def fit_logistic(games, features, lam):
    """邏輯迴歸，Newton 法。回傳 (means, stds, weights)，weights[0] 為截距。"""
    means, stds = standardize_params(games, features)
    x = [design_row(g, features, means, stds) for g in games]
    y = [g["homeWin"] for g in games]
    k = len(features) + 1
    w = [0.0] * k

    def objective(w):
        total = 0.0
        for xi, yi in zip(x, y):
            z = sum(wj * xj for wj, xj in zip(w, xi))
            # log loss（數值穩定寫法）
            total += max(z, 0.0) - yi * z + math.log1p(math.exp(-abs(z)))
        return total + 0.5 * lam * sum(wj * wj for wj in w[1:])

    for _ in range(100):
        grad = [0.0] * k
        hess = [[0.0] * k for _ in range(k)]
        for xi, yi in zip(x, y):
            p = sigmoid(sum(wj * xj for wj, xj in zip(w, xi)))
            diff = p - yi
            weight = p * (1.0 - p)
            for i in range(k):
                grad[i] += diff * xi[i]
                for j in range(k):
                    hess[i][j] += weight * xi[i] * xi[j]
        for i in range(1, k):
            grad[i] += lam * w[i]
            hess[i][i] += lam
        step = solve_linear(hess, grad)
        # 回溯線搜尋，確保目標函數下降
        current = objective(w)
        scale = 1.0
        while scale > 1e-10:
            candidate = [wj - scale * sj for wj, sj in zip(w, step)]
            if objective(candidate) <= current:
                break
            scale *= 0.5
        w = [wj - scale * sj for wj, sj in zip(w, step)]
        if max(abs(scale * sj) for sj in step) < 1e-10:
            break
    return means, stds, w


def fit_ridge(games, features, target, lam):
    """線性迴歸（ridge），正規方程。回傳 (means, stds, weights)。"""
    means, stds = standardize_params(games, features)
    k = len(features) + 1
    a = [[0.0] * k for _ in range(k)]
    b = [0.0] * k
    for g in games:
        xi = design_row(g, features, means, stds)
        yi = g[target]
        for i in range(k):
            b[i] += xi[i] * yi
            for j in range(k):
                a[i][j] += xi[i] * xi[j]
    for i in range(1, k):
        a[i][i] += lam
    w = solve_linear(a, b)
    return means, stds, w


def predict_prob(model, features, game):
    means, stds, w = model
    xi = design_row(game, features, means, stds)
    return sigmoid(sum(wj * xj for wj, xj in zip(w, xi)))


def predict_value(model, features, game):
    means, stds, w = model
    xi = design_row(game, features, means, stds)
    return sum(wj * xj for wj, xj in zip(w, xi))


# ---------------------------------------------------------------- 挑正則化強度
# 只用訓練資料：時間序 expanding-window。
# 訓練集 2460 場切成：先用前 1230 場訓練、驗證接下來 410 場；
# 再用前 1640 場訓練、驗證接下來 410 場；再用前 2050 場、驗證最後 410 場。

def cv_folds(train_games):
    n = len(train_games)
    first = n // 2
    block = (n - first) // 3
    folds = []
    start = first
    while start + block <= n:
        folds.append((train_games[:start], train_games[start:start + block]))
        start += block
    return folds


def pick_lambda_logistic(train_games):
    folds = cv_folds(train_games)
    results = []
    for lam in LOGISTIC_LAMBDAS:
        total_loss, total_n = 0.0, 0
        for fit_games, val_games in folds:
            model = fit_logistic(fit_games, WIN_FEATURES, lam)
            for g in val_games:
                p = min(max(predict_prob(model, WIN_FEATURES, g), 1e-15), 1 - 1e-15)
                total_loss += -(g["homeWin"] * math.log(p)
                                + (1 - g["homeWin"]) * math.log(1 - p))
                total_n += 1
        results.append((lam, total_loss / total_n))
    best = min(results, key=lambda t: t[1])
    return best[0], results, folds


def pick_lambda_ridge(train_games, features, target):
    folds = cv_folds(train_games)
    results = []
    for lam in RIDGE_LAMBDAS:
        total_err, total_n = 0.0, 0
        for fit_games, val_games in folds:
            model = fit_ridge(fit_games, features, target, lam)
            for g in val_games:
                total_err += abs(predict_value(model, features, g) - g[target])
                total_n += 1
        results.append((lam, total_err / total_n))
    best = min(results, key=lambda t: t[1])
    return best[0], results


# ---------------------------------------------------------------- 考試

def exam_metrics(exam_games, win_model, margin_model, total_model, train_home_rate):
    n = len(exam_games)
    correct = 0
    log_loss = 0.0
    brier = 0.0
    margin_err = 0.0
    total_err = 0.0
    disagree = 0
    bins = [{"lo": i / 10, "hi": (i + 1) / 10, "n": 0, "pred": 0.0, "wins": 0}
            for i in range(10)]
    for g in exam_games:
        p = predict_prob(win_model, WIN_FEATURES, g)
        pred_margin = predict_value(margin_model, MARGIN_FEATURES, g)
        pred_total = predict_value(total_model, TOTAL_FEATURES, g)
        if (p >= 0.5) == (g["homeWin"] == 1):
            correct += 1
        pc = min(max(p, 1e-15), 1 - 1e-15)
        log_loss += -(g["homeWin"] * math.log(pc)
                      + (1 - g["homeWin"]) * math.log(1 - pc))
        brier += (p - g["homeWin"]) ** 2
        margin_err += abs(pred_margin - g["margin"])
        total_err += abs(pred_total - g["total"])
        if (p > 0.5) != (pred_margin > 0):
            disagree += 1
        idx = min(int(p * 10), 9)
        bins[idx]["n"] += 1
        bins[idx]["pred"] += p
        bins[idx]["wins"] += g["homeWin"]

    home_wins = sum(g["homeWin"] for g in exam_games)
    # 「永遠猜主隊贏」對照：accuracy 直接算；log loss 用常數機率
    # （訓練集主隊勝率）當基準，因為機率寫死 100% 時 log loss 無法計算。
    base_p = min(max(train_home_rate, 1e-15), 1 - 1e-15)
    base_log_loss = -(home_wins * math.log(base_p)
                      + (n - home_wins) * math.log(1 - base_p)) / n
    base_brier = (home_wins * (1 - base_p) ** 2
                  + (n - home_wins) * base_p ** 2) / n

    return {
        "games": n,
        "accuracy": correct / n,
        "correct": correct,
        "logLoss": log_loss / n,
        "brier": brier / n,
        "marginMAE": margin_err / n,
        "totalMAE": total_err / n,
        "disagree": disagree,
        "examHomeWinRate": home_wins / n,
        "baseline": {
            "alwaysHomeAccuracy": home_wins / n,
            "constantProb": train_home_rate,
            "logLoss": base_log_loss,
            "brier": base_brier,
        },
        "calibration": [
            {
                "range": f"{b['lo']:.0%}-{b['hi']:.0%}",
                "games": b["n"],
                "avgPredicted": (b["pred"] / b["n"]) if b["n"] else None,
                "actualHomeWinRate": (b["wins"] / b["n"]) if b["n"] else None,
            }
            for b in bins
        ],
    }


# ---------------------------------------------------------------- 輸出

def raw_coefficients(model, features):
    """把標準化權重換算回原始單位，方便之後直接套用。"""
    means, stds, w = model
    raw = {name: w[i + 1] / stds[name] for i, name in enumerate(features)}
    intercept = w[0] - sum(w[i + 1] * means[name] / stds[name]
                           for i, name in enumerate(features))
    return intercept, raw


def model_json(model, features, lam):
    means, stds, w = model
    raw_intercept, raw = raw_coefficients(model, features)
    return {
        "features": features,
        "featureMeans": means,
        "featureStds": stds,
        "intercept": w[0],
        "coefficientsStandardized": {name: w[i + 1] for i, name in enumerate(features)},
        "rawIntercept": raw_intercept,
        "rawCoefficients": raw,
        "l2Lambda": lam,
    }


def fmt_pct(x):
    return f"{x:.1%}" if x is not None else "-"


def build_report(games, train_games, exam_games, picks, metrics, final_models):
    win_lam, win_cv, folds = picks["win"]
    margin_lam, margin_cv = picks["margin"]
    total_lam, total_cv = picks["total"]
    base = metrics["baseline"]

    lines = []
    lines.append("# 新勝率模型考試報告")
    lines.append("")
    lines.append(f"訓練日期：{date.today().isoformat()}")
    lines.append("")
    lines.append("## 規格")
    lines.append("")
    lines.append(f"- 資料：`backend/historical_features_all.csv`，共 {len(games)} 場"
                 f"（{games[0]['date']} ~ {games[-1]['date']}），照時間排序。")
    lines.append(f"- 切分：前 {len(train_games)} 場訓練（{train_games[0]['date']} ~ "
                 f"{train_games[-1]['date']}），後 {len(exam_games)} 場考試"
                 f"（{exam_games[0]['date']} ~ {exam_games[-1]['date']}）。"
                 "考試資料訓練時完全不看，也不用來挑任何參數，考試只考一次。")
    lines.append("- 勝率模型：邏輯迴歸，因素為主場（截距）、攻防效率差 netDiff、"
                 "主隊背靠背 homeB2B、客隊背靠背 awayB2B、近況差 momentumDiff、"
                 "投籃效率差 efgDiff。")
    lines.append("- 分差模型：線性迴歸（ridge），用同樣因素的「差」估分差（主隊得分-客隊得分）。")
    lines.append("- 總分模型：線性迴歸（ridge），用兩隊節奏、投籃效率、失誤、"
                 "進攻籃板、罰球率的「和」估總分。")
    lines.append("- 因素先標準化（平均與標準差只用訓練資料算）。")
    lines.append("")
    lines.append("## 正則化強度怎麼挑（只用訓練資料）")
    lines.append("")
    lines.append("訓練集內部用時間序 expanding-window 驗證：")
    for fit_games, val_games in folds:
        lines.append(f"- 用前 {len(fit_games)} 場訓練，驗證接下來 {len(val_games)} 場"
                     f"（{val_games[0]['date']} ~ {val_games[-1]['date']}）")
    lines.append("")
    lines.append("勝率模型（驗證 log loss，越低越好）："
                 + "、".join(f"λ={lam:g} → {score:.4f}" for lam, score in win_cv)
                 + f"。挑 λ={win_lam:g}。")
    lines.append("分差模型（驗證平均誤差，單位分，越低越好）："
                 + "、".join(f"λ={lam:g} → {score:.3f}" for lam, score in margin_cv)
                 + f"。挑 λ={margin_lam:g}。")
    lines.append("總分模型（驗證平均誤差，單位分，越低越好）："
                 + "、".join(f"λ={lam:g} → {score:.3f}" for lam, score in total_cv)
                 + f"。挑 λ={total_lam:g}。")
    lines.append("")
    lines.append("## 考試成績（342 場，模型沒看過的比賽）")
    lines.append("")
    lines.append(f"- 勝率模型猜對：{metrics['correct']}/{metrics['games']} 場，"
                 f"**{fmt_pct(metrics['accuracy'])}**")
    lines.append(f"- log loss：**{metrics['logLoss']:.4f}**（越低越好）")
    lines.append(f"- Brier：**{metrics['brier']:.4f}**（越低越好）")
    lines.append(f"- 對照「永遠猜主隊贏」：猜對 {fmt_pct(base['alwaysHomeAccuracy'])}"
                 f"（考試期間主隊實際勝率 {fmt_pct(metrics['examHomeWinRate'])}）；"
                 f"log loss 對照用常數機率 {fmt_pct(base['constantProb'])}"
                 f"（訓練集主隊勝率）算，log loss {base['logLoss']:.4f}、"
                 f"Brier {base['brier']:.4f}。")
    lines.append(f"- 分差模型平均誤差：**{metrics['marginMAE']:.2f} 分**")
    lines.append(f"- 總分模型平均誤差：**{metrics['totalMAE']:.2f} 分**")
    lines.append(f"- 勝率方向與分差方向不一致：{metrics['disagree']} 場"
                 "（勝率看好一隊、預測分差看好另一隊；清單選邊以勝率為準，"
                 "預測贏幾分只是參考）。")
    lines.append("")
    lines.append("### 校準表（說幾 %，實際贏幾 %）")
    lines.append("")
    lines.append("| 預測主隊勝率 | 場數 | 平均預測 | 實際主隊勝率 |")
    lines.append("|---|---|---|---|")
    for b in metrics["calibration"]:
        lines.append(f"| {b['range']} | {b['games']} | {fmt_pct(b['avgPredicted'])} "
                     f"| {fmt_pct(b['actualHomeWinRate'])} |")
    lines.append("")
    lines.append("## 正式模型（考試後用全部 2802 場重訓）")
    lines.append("")
    lines.append("正則化強度沿用訓練集挑好的值，標準化用全部資料重算，"
                 "權重存在 `weights.json`。")
    lines.append("")
    for label, (model, features, lam) in final_models.items():
        means, stds, w = model
        lines.append(f"### {label}（λ={lam:g}）")
        lines.append("")
        lines.append(f"- 截距（主場）：{w[0]:.4f}")
        for i, name in enumerate(features):
            lines.append(f"- {name}：{w[i + 1]:.4f}（標準化後權重）")
        lines.append("")
    lines.append("## 怎麼重跑")
    lines.append("")
    lines.append("在 repo 根目錄執行（Windows）：`python model\\train.py`。"
                 "只用 Python 標準函式庫，不需安裝任何套件。")
    lines.append("")
    return "\n".join(lines)


# ---------------------------------------------------------------- 主流程

def main(argv):
    data_path = Path(argv[1]) if len(argv) > 1 else DEFAULT_DATA
    games = load_games(data_path)
    check_data(games)
    train_games = games[:TRAIN_GAMES]
    exam_games = games[TRAIN_GAMES:]

    print("\n== 在訓練集內部挑正則化強度（不看考試集）==")
    win_lam, win_cv, folds = pick_lambda_logistic(train_games)
    print("驗證切法（expanding-window）：")
    for fit_games, val_games in folds:
        print(f"  用前 {len(fit_games)} 場訓練，驗證接下來 {len(val_games)} 場"
              f"（{val_games[0]['date']} ~ {val_games[-1]['date']}）")
    print("勝率模型驗證 log loss：" +
          "、".join(f"λ={lam:g} → {s:.4f}" for lam, s in win_cv) +
          f"；挑 λ={win_lam:g}")
    margin_lam, margin_cv = pick_lambda_ridge(train_games, MARGIN_FEATURES, "margin")
    print("分差模型驗證平均誤差（分）：" +
          "、".join(f"λ={lam:g} → {s:.3f}" for lam, s in margin_cv) +
          f"；挑 λ={margin_lam:g}")
    total_lam, total_cv = pick_lambda_ridge(train_games, TOTAL_FEATURES, "total")
    print("總分模型驗證平均誤差（分）：" +
          "、".join(f"λ={lam:g} → {s:.3f}" for lam, s in total_cv) +
          f"；挑 λ={total_lam:g}")

    print("\n== 用 2460 場訓練，考 342 場 ==")
    win_model = fit_logistic(train_games, WIN_FEATURES, win_lam)
    margin_model = fit_ridge(train_games, MARGIN_FEATURES, "margin", margin_lam)
    total_model = fit_ridge(train_games, TOTAL_FEATURES, "total", total_lam)
    train_home_rate = sum(g["homeWin"] for g in train_games) / len(train_games)
    metrics = exam_metrics(exam_games, win_model, margin_model, total_model,
                           train_home_rate)
    base = metrics["baseline"]
    print(f"勝率模型猜對 {metrics['correct']}/{metrics['games']} 場"
          f"（{fmt_pct(metrics['accuracy'])}），log loss {metrics['logLoss']:.4f}，"
          f"Brier {metrics['brier']:.4f}")
    print(f"永遠猜主隊贏：猜對 {fmt_pct(base['alwaysHomeAccuracy'])}；"
          f"常數機率 {fmt_pct(base['constantProb'])} 對照 log loss "
          f"{base['logLoss']:.4f}，Brier {base['brier']:.4f}")
    print(f"分差平均誤差 {metrics['marginMAE']:.2f} 分；"
          f"總分平均誤差 {metrics['totalMAE']:.2f} 分")
    print(f"勝率方向與分差方向不一致：{metrics['disagree']} 場")
    print("校準表：")
    for b in metrics["calibration"]:
        print(f"  預測 {b['range']}：{b['games']} 場，平均預測 "
              f"{fmt_pct(b['avgPredicted'])}，實際主隊勝率 "
              f"{fmt_pct(b['actualHomeWinRate'])}")

    print("\n== 用全部 2802 場重訓正式模型 ==")
    final_win = fit_logistic(games, WIN_FEATURES, win_lam)
    final_margin = fit_ridge(games, MARGIN_FEATURES, "margin", margin_lam)
    final_total = fit_ridge(games, TOTAL_FEATURES, "total", total_lam)
    final_models = {
        "勝率模型（邏輯迴歸）": (final_win, WIN_FEATURES, win_lam),
        "分差模型（線性迴歸）": (final_margin, MARGIN_FEATURES, margin_lam),
        "總分模型（線性迴歸）": (final_total, TOTAL_FEATURES, total_lam),
    }
    weights = {
        "trainedDate": date.today().isoformat(),
        "trainingGames": len(games),
        "dataRange": [games[0]["date"], games[-1]["date"]],
        "exam": {
            "games": metrics["games"],
            "accuracy": metrics["accuracy"],
            "logLoss": metrics["logLoss"],
            "brier": metrics["brier"],
            "marginMAE": metrics["marginMAE"],
            "totalMAE": metrics["totalMAE"],
            "disagreeGames": metrics["disagree"],
        },
        "winProbability": model_json(final_win, WIN_FEATURES, win_lam),
        "margin": model_json(final_margin, MARGIN_FEATURES, margin_lam),
        "total": model_json(final_total, TOTAL_FEATURES, total_lam),
    }
    weights_path = SCRIPT_DIR / "weights.json"
    with open(weights_path, "w", encoding="utf-8") as f:
        json.dump(weights, f, ensure_ascii=False, indent=2)
        f.write("\n")
    print(f"權重已寫入 {weights_path}")

    picks = {"win": (win_lam, win_cv, folds),
             "margin": (margin_lam, margin_cv),
             "total": (total_lam, total_cv)}
    report = build_report(games, train_games, exam_games, picks, metrics, final_models)
    report_path = SCRIPT_DIR / "EXAM_REPORT.md"
    with open(report_path, "w", encoding="utf-8") as f:
        f.write(report)
    print(f"考試報告已寫入 {report_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
