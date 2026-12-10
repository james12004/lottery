#!/usr/bin/env python3
"""估計台灣運彩機率模組所需的參數，並做校準驗證。

資料：backend/historical_features_train.csv（2460 場）＋
      backend/historical_features_test.csv（336 場），三季例行賽。

估計項目：
  * σ_total：總分殘差標準差。預測總分用前端公式重算，但 CSV 只存
    Net Rating（ORTG−DRTG）與節奏，沒有分開的 ORTG/DRTG，所以用
    節奏版預測總分：predTotal = 2 × 當季聯盟平均 ORTG × avgPace/100，
    當季聯盟平均 ORTG 由該季實際總分反推（全域參數，非單場資訊）。
    這個近似忽略了各隊 ORTG+DRTG 總和的差異，因此量到的 σ_total
    會比前端真實殘差標準差略大——偏保守（機率往 50% 靠），報告裡會誠實註明。
  * 分差殘差標準差：實際分差 − projectedSpread，對照前端 gameStdDev=11.5。
    實測約 14.5 分，代表用 11.5 算勝分差會系統性高估小分差區間、低估大勝區間；
    本腳本同時報告兩種 σ 的勝分差校準誤差，供前端選用。
  * 二元得分模型：μ_h=(predTotal+spread)/2、μ_a=(predTotal−spread)/2，
    量主客隊得分殘差的 σ_h、σ_a 與相關係數 ρ。

校準驗證（訓練集與測試集分開報告）：
  * 勝分差 12/6/3 選項：各區間預測機率平均 vs 實際落點頻率（σ=11.5 與 σ=實測值兩版）。
  * 讓分：盤口 = 預測讓分 ± 3 時，預測過盤率 vs 實際過盤率。
  * 大小：總分線 = 預測總分 + {−10,−5,0,5,10} 時，預測大分率 vs 實際大分率。
  * 單雙：實際總分單數比例。

用法（repo 根目錄）：
    python backend/estimate_sportslottery_params.py
"""
from __future__ import annotations

import csv
import math
import sys

GAME_STD_DEV = 11.5

WEIGHTS = {
    "homeCourtAdvantage": 1.93,
    "netRatingWeight": 0.575,
    "homeB2BPenalty": -2.64,
    "awayB2BPenalty": -0.6,
    "momentumWeight": 1.53,
    "efgWeight": 0.02,
}
ALTITUDE_BONUS = {"DEN": 1.0, "UTA": 0.5}


def norm_cdf(x: float) -> float:
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def clamp(v: float, lo: float, hi: float) -> float:
    return min(hi, max(lo, v))


def frontend_spread(row: dict) -> float:
    """用 CSV 欄位重算前端公式的預測讓分（與 projectedSpread 欄位對照）。"""
    tov_diff = float(row["awayTov"]) - float(row["homeTov"])
    orb_diff = float(row["homeOrb"]) - float(row["awayOrb"])
    ftr_diff = float(row["homeFtr"]) - float(row["awayFtr"])
    ff = clamp(
        float(row["efgDiff"]) * WEIGHTS["efgWeight"]
        + tov_diff * 0.14
        + orb_diff * 0.08
        + ftr_diff * 0.05,
        -2.5,
        2.5,
    )
    return (
        float(row["netDiff"]) * WEIGHTS["netRatingWeight"]
        + (WEIGHTS["homeCourtAdvantage"] + ALTITUDE_BONUS.get(row["homeTeam"], 0.0))
        + (WEIGHTS["homeB2BPenalty"] if int(row["homeB2B"]) else 0.0)
        - (WEIGHTS["awayB2BPenalty"] if int(row["awayB2B"]) else 0.0)
        + float(row["momentumDiff"]) * WEIGHTS["momentumWeight"]
        + ff
    )


def load(path: str) -> list[dict]:
    with open(path, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def mean(xs: list[float]) -> float:
    return sum(xs) / len(xs)


def std(xs: list[float]) -> float:
    m = mean(xs)
    return math.sqrt(sum((x - m) ** 2 for x in xs) / (len(xs) - 1))


def corr(xs: list[float], ys: list[float]) -> float:
    mx, my = mean(xs), mean(ys)
    num = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    den = math.sqrt(sum((x - mx) ** 2 for x in xs) * sum((y - my) ** 2 for y in ys))
    return num / den if den else 0.0


def season_league_ortg(rows: list[dict]) -> dict[str, float]:
    """由各季實際總分反推當季聯盟平均 ORTG（全域參數）。"""
    by_season: dict[str, list[float]] = {}
    for r in rows:
        avg_pace = (float(r["homePace"]) + float(r["awayPace"])) / 2.0
        implied = (float(r["homePts"]) + float(r["awayPts"])) / 2.0 / (avg_pace / 100.0)
        by_season.setdefault(r["season"], []).append(implied)
    return {s: mean(v) for s, v in by_season.items()}


def predicted_total(row: dict, league_ortg: dict[str, float]) -> float:
    avg_pace = (float(row["homePace"]) + float(row["awayPace"])) / 2.0
    return 2.0 * league_ortg[row["season"]] * (avg_pace / 100.0)


# 勝分差區間（主隊分差帶，客隊取對稱）：(lo, hi]，hi=None 表 >lo；lo=None 表 <=hi。
BANDS_12 = [
    ("主 1–5", 0.5, 5.5),
    ("主 6–10", 5.5, 10.5),
    ("主 11–15", 10.5, 15.5),
    ("主 16–20", 15.5, 20.5),
    ("主 21–25", 20.5, 25.5),
    ("主 26+", 25.5, None),
    ("客 1–5", -5.5, -0.5),
    ("客 6–10", -10.5, -5.5),
    ("客 11–15", -15.5, -10.5),
    ("客 16–20", -20.5, -15.5),
    ("客 21–25", -25.5, -20.5),
    ("客 26+", None, -25.5),
]

BANDS_6 = [
    ("主 1–5", 0.5, 5.5),
    ("主 6–10", 5.5, 10.5),
    ("主 >10", 10.5, None),
    ("客 1–5", -5.5, -0.5),
    ("客 6–10", -10.5, -5.5),
    ("客 >10", None, -10.5),
]

BANDS_3 = [
    ("主 >5", 5.5, None),
    ("其他（±5 內）", -5.5, 5.5),
    ("客 >5", None, -5.5),
]


def band_prob(spread: float, lo, hi, sd: float) -> float:
    if lo is None:
        return norm_cdf((hi - spread) / sd)
    if hi is None:
        return 1.0 - norm_cdf((lo - spread) / sd)
    return norm_cdf((hi - spread) / sd) - norm_cdf((lo - spread) / sd)


def band_hit(margin: float, lo, hi) -> bool:
    if lo is None:
        return margin <= hi
    if hi is None:
        return margin >= lo
    return lo <= margin < hi


def calibrate_bands(rows: list[dict], bands, sd: float, label: str) -> float:
    margins = [float(r["homePts"]) - float(r["awayPts"]) for r in rows]
    spreads = [float(r["projectedSpread"]) for r in rows]
    print(f"  --- {label}（σ={sd:.2f}）---")
    print(f"  {'區間':<16}{'預測平均':>10}{'實際頻率':>10}{'場數':>6}{'誤差(pp)':>10}")
    errs = []
    # 每場比賽先把各檔機率正規化（總和為 1）：主客 1–5 分兩檔之間漏了
    # 分差為 0（和局）的機率，NBA 全場含延長賽不可能和局，前端顯示時
    # 會把這部分按比例分攤；這裡的校準用同樣的正規化後機率。
    raw = [[band_prob(s, lo, hi, sd) for _, lo, hi in bands] for s in spreads]
    normed = [[p / sum(ps) if sum(ps) > 0 else p for p in ps] for ps in raw]
    for j, (name, lo, hi) in enumerate(bands):
        preds = [ps[j] for ps in normed]
        hits = [1.0 if band_hit(m, lo, hi) else 0.0 for m in margins]
        err = (mean(preds) - mean(hits)) * 100
        errs.append(abs(err))
        print(
            f"  {name:<16}{mean(preds) * 100:>9.2f}%{mean(hits) * 100:>9.2f}%"
            f"{len(rows):>6}{err:>9.2f}"
        )
    mae = mean(errs)
    print(f"  平均絕對誤差（MAE）：{mae:.2f} 個百分點")
    return mae


def analyze(rows: list[dict], league_ortg: dict[str, float], label: str) -> dict:
    print(f"\n===== {label}（{len(rows)} 場）=====")
    diffs = [abs(frontend_spread(r) - float(r["projectedSpread"])) for r in rows]
    print(f"讓分重算對照：與 CSV 欄位平均絕對差 {mean(diffs):.4f} 分（最大 {max(diffs):.4f}）")

    margins = [float(r["homePts"]) - float(r["awayPts"]) for r in rows]
    totals = [float(r["homePts"]) + float(r["awayPts"]) for r in rows]
    pred_totals = [predicted_total(r, league_ortg) for r in rows]
    spreads = [float(r["projectedSpread"]) for r in rows]

    spread_resid = [m - s for m, s in zip(margins, spreads)]
    spread_sd = std(spread_resid)
    print(
        f"分差殘差：平均 {mean(spread_resid):+.2f} 分，標準差 {spread_sd:.2f} 分"
        f"（前端 gameStdDev = {GAME_STD_DEV}）"
    )
    total_resid = [t - p for t, p in zip(totals, pred_totals)]
    sigma_total = std(total_resid)
    print(
        f"總分殘差：平均 {mean(total_resid):+.2f} 分，標準差 σ_total = {sigma_total:.2f} 分"
        f"（實際總分平均 {mean(totals):.1f}，預測總分平均 {mean(pred_totals):.1f}）"
    )

    mu_h = [(p + s) / 2.0 for p, s in zip(pred_totals, spreads)]
    mu_a = [(p - s) / 2.0 for p, s in zip(pred_totals, spreads)]
    home_resid = [float(r["homePts"]) - m for r, m in zip(rows, mu_h)]
    away_resid = [float(r["awayPts"]) - m for r, m in zip(rows, mu_a)]
    print(
        f"二元模型：σ_h = {std(home_resid):.2f} 分，σ_a = {std(away_resid):.2f} 分，"
        f"主客得分殘差相關係數 ρ = {corr(home_resid, away_resid):+.3f}"
    )
    print(
        f"  （殘差平均：主隊 {mean(home_resid):+.2f}，客隊 {mean(away_resid):+.2f}；"
        f"分差殘差與總分殘差相關係數 {corr(spread_resid, total_resid):+.3f}）"
    )

    odd_rate = sum(1 for t in totals if int(t) % 2 == 1) / len(totals)
    print(f"單雙：實際總分單數比例 {odd_rate * 100:.2f}%（理論約 50%）")

    mae_115 = calibrate_bands(rows, BANDS_12, GAME_STD_DEV, "勝分差 12 選項")
    mae_emp = calibrate_bands(rows, BANDS_12, spread_sd, "勝分差 12 選項（實測 σ）")
    print(f"  → σ=11.5 的 MAE {mae_115:.2f}pp，σ={spread_sd:.2f} 的 MAE {mae_emp:.2f}pp")
    calibrate_bands(rows, BANDS_6, spread_sd, "勝分差 6 選項（實測 σ）")
    calibrate_bands(rows, BANDS_3, spread_sd, "勝分差 3 選項（實測 σ）")

    print("  --- 讓分校準（實測 σ）---")
    for offset in (-3.0, 0.0, 3.0):
        pred = 1.0 - norm_cdf(offset / spread_sd)
        hits = [1.0 if m > (s + offset) else 0.0 for m, s in zip(margins, spreads)]
        pushes = [1.0 if m == (s + offset) else 0.0 for m, s in zip(margins, spreads)]
        print(
            f"  盤口=預測讓分{offset:+.0f}：預測過盤率 {pred * 100:.2f}%，"
            f"實際過盤率 {mean(hits) * 100:.2f}%，走盤率 {mean(pushes) * 100:.2f}%"
        )

    print("  --- 大小校準（用 σ_total）---")
    for offset in (-10.0, -5.0, 0.0, 5.0, 10.0):
        pred = 1.0 - norm_cdf(offset / sigma_total)
        hits = [1.0 if t > (p + offset) else 0.0 for t, p in zip(totals, pred_totals)]
        print(
            f"  總分線=預測總分{offset:+.0f}：預測大分率 {pred * 100:.2f}%，"
            f"實際大分率 {mean(hits) * 100:.2f}%"
        )
    return {
        "sigma_total": sigma_total,
        "sigma_h": std(home_resid),
        "sigma_a": std(away_resid),
        "rho": corr(home_resid, away_resid),
        "spread_resid_std": spread_sd,
    }


def main() -> int:
    train = load("backend/historical_features_train.csv")
    test = load("backend/historical_features_test.csv")
    both = train + test
    league_ortg = season_league_ortg(both)
    print("台灣運彩機率模組參數估計與校準驗證")
    print("資料：2024-25 + 2025-26（訓練集）與 2026-27 至 12/6（測試集）")
    print(
        "當季聯盟平均 ORTG（由實際總分反推）："
        + "、".join(f"{s}={v:.1f}" for s, v in sorted(league_ortg.items()))
    )
    tr = analyze(train, league_ortg, "訓練集")
    te = analyze(test, league_ortg, "測試集")
    allp = analyze(both, league_ortg, "全部三季")
    print("\n===== 建議寫進前端的參數（全部三季實測值）=====")
    print(f"SPREAD_STD_DEV（分差殘差標準差）= {allp['spread_resid_std']:.2f}")
    print(f"TOTAL_STD_DEV (σ_total) = {allp['sigma_total']:.2f}")
    print(f"HOME_SCORE_STD_DEV (σ_h) = {allp['sigma_h']:.2f}")
    print(f"AWAY_SCORE_STD_DEV (σ_a) = {allp['sigma_a']:.2f}")
    print(f"SCORE_CORRELATION (ρ) = {allp['rho']:.3f}")
    print(f"訓練集 σ_total = {tr['sigma_total']:.2f}，測試集 σ_total = {te['sigma_total']:.2f}")
    print(f"訓練集分差殘差標準差 = {tr['spread_resid_std']:.2f}，測試集 = {te['spread_resid_std']:.2f}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
