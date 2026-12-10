#!/usr/bin/env python3
"""階段 0：順序回測——模擬「一場一場打完、模型一場一場學」。

走過 2026-27 的測試集（backend/historical_features_test.csv，336 場）：
每場先用當前權重預測並記錄指標，再用實際結果做一次線上更新
（probit SGD，見 backend/online_update.py），下一場繼續。

跑三種對照：
  * 線上學習：η × ρ 九組 grid（0.01/0.03/0.10 × 0.001/0.002/0.004），
    看哪組在「最後 100 場」上最好。
  * 固定基礎權重（完全不更新）。
  * 固定 2026-12-06 舊權重（backend/model_weights.json）。

關機補學模擬：同樣的比賽再跑一次，改成「每 7 天開一次機」——
每 7 天把這 7 天內結算的比賽一次補學（順序照日期）。
預測時用的是視窗開始時的權重（關機期間沒學），
但最終權重應該與天天學幾乎完全相同（差異只在浮點運算順序，約 1e-12 級）；
如果差異大到看得見，表示補算的順序或標記邏輯有 bug，必須修掉。

重訓模擬（完整 336 場才跑）：在第 100、200 場做完整重訓，
候選權重分別用 (a) 全部數據與 (b) 最近兩季訓練，在接下來 100 場上驗證。
（雲端切片 --games 100 跑不到這段，因為驗證窗不夠。）

判斷標準（go / no-go）：線上學習要在「最後 100 場」的 Brier 上
比固定權重好至少 0.005 且 logLoss 同時不變差，才算有增益；
否則結論就是「無增益」。336 場很小，Brier 差異小於約 0.005 幾乎都是雜訊。
場數少於 336 時（雲端切片），印出的判斷只代表「機制正確與否」，
不能當作有無增益的結論。

只用 Python 標準函式庫。

用法（雲端切片，只驗證機制）：
  python backend/sequential_backtest.py --games 100 --base-weights pr5
用法（使用者電腦，完整回測）：
  python backend/sequential_backtest.py --base-weights pr5
  python backend/sequential_backtest.py --base-weights backend/refit_base_weights.json
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import os
import sys
from datetime import datetime, timedelta

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from online_update import (  # noqa: E402
    DEFAULT_PARAMS,
    apply_delta,
    catch_up,
    empty_state,
    probit_prob,
)
from train import fit_probit, frontend_prob_simple  # noqa: E402

# PR #5 完整重訓驗證算出的那組基礎權重（2024-25 + 2025-26，2460 場）。
# 雲端切片用這組當基礎權重，不必在雲端重跑 2460 場重訓。
PR5_BASE_WEIGHTS = {
    "homeCourtAdvantage": 1.8561,
    "netRatingWeight": 0.7218,
    "homeB2BPenalty": -2.6401,
    "awayB2BPenalty": -1.2286,
    "momentumWeight": -0.6191,
    "efgWeight": 0.0969,
    "gameStdDev": 11.5,
}

ETA_GRID = [0.01, 0.03, 0.10]
RHO_GRID = [0.001, 0.002, 0.004]
DEFAULT_ETA = 0.03
DEFAULT_RHO = 0.002
VALIDATION_WINDOW = 100
GO_NOGO_BRIER_IMPROVEMENT = 0.005


def load_feature_rows(path: str) -> list[dict]:
    with open(path, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    out = []
    for r in rows:
        out.append({
            "id": r["game_id"],
            "date": r["date"],
            "season": r.get("season", ""),
            "status": "settled",
            "actualHomeWin": r["actualHomeWin"] == "1",
            "features": {
                "netDiff": float(r["netDiff"]),
                "homeB2B": float(r["homeB2B"]),
                "awayB2B": float(r["awayB2B"]),
                "momentumDiff": float(r["momentumDiff"]),
                "efgDiff": float(r["efgDiff"]),
            },
        })
    out.sort(key=lambda g: (str(g["date"]), str(g["id"])))
    return out


def load_base_weights(spec: str) -> dict:
    if spec == "pr5":
        return dict(PR5_BASE_WEIGHTS)
    with open(spec, encoding="utf-8") as f:
        data = json.load(f)
    weights = data.get("weights", data)
    return {
        "homeCourtAdvantage": float(weights["homeCourtAdvantage"]),
        "netRatingWeight": float(weights["netRatingWeight"]),
        "homeB2BPenalty": float(weights["homeB2BPenalty"]),
        "awayB2BPenalty": float(weights["awayB2BPenalty"]),
        "momentumWeight": float(weights["momentumWeight"]),
        "efgWeight": float(weights["efgWeight"]),
        "gameStdDev": float(weights.get("gameStdDev", 11.5)),
    }


def _clamp_prob(p: float) -> float:
    return min(0.999, max(0.001, p))


def window_metrics(games: list[dict], probs: list[float]) -> dict:
    """games 與 probs 一一對應，算準確率 / Brier / logLoss。"""
    n = len(games)
    if n == 0:
        return {"n": 0, "accuracy": None, "brierScore": None, "logLoss": None}
    correct = 0
    brier = 0.0
    logloss = 0.0
    for g, p in zip(games, probs):
        p = _clamp_prob(p)
        y = 1 if g["actualHomeWin"] else 0
        if (p >= 0.5) == bool(y):
            correct += 1
        brier += (p - y) ** 2
        logloss += -(y * math.log(p) + (1 - y) * math.log(1 - p))
    return {"n": n, "accuracy": round(correct / n, 4),
            "brierScore": round(brier / n, 4), "logLoss": round(logloss / n, 4)}


def run_daily(games: list[dict], base_weights: dict, params: dict) -> dict:
    """天天學：每場先預測、再更新。回傳預測機率、最終 delta、最終權重。"""
    state = empty_state("backtest")
    probs: list[float] = []
    for g in games:
        effective = apply_delta(base_weights, state["delta"])
        probs.append(probit_prob(effective, g["features"]))
        new_state, _ = catch_up([g], base_weights, params, state)
        state = new_state
    return {"probs": probs, "delta": state["delta"],
            "weights": apply_delta(base_weights, state["delta"])}


def run_shutdown(games: list[dict], base_weights: dict, params: dict,
                 window_days: int = 7) -> dict:
    """關機補學：每 window_days 天開一次機。視窗內的比賽先用視窗開始時
    的權重預測，視窗結束時把視窗內結算的比賽按日期順序一次補學。"""
    state = empty_state("backtest")
    probs: list[float] = [0.0] * len(games)
    start = datetime.strptime(games[0]["date"], "%Y-%m-%d")
    windows: dict[int, list[int]] = {}
    for i, g in enumerate(games):
        day = (datetime.strptime(g["date"], "%Y-%m-%d") - start).days
        windows.setdefault(day // window_days, []).append(i)
    for w in sorted(windows):
        idxs = windows[w]
        # 預測：整窗用開機前的權重（關機期間沒學）。
        effective = apply_delta(base_weights, state["delta"])
        for i in idxs:
            probs[i] = probit_prob(effective, games[i]["features"])
        # 補學：視窗內比賽按日期順序。
        window_games = sorted((games[i] for i in idxs),
                              key=lambda g: (str(g["date"]), str(g["id"])))
        new_state, _ = catch_up(window_games, base_weights, params, state)
        state = new_state
    return {"probs": probs, "delta": state["delta"],
            "weights": apply_delta(base_weights, state["delta"])}


def design_row(features: dict) -> list[float]:
    return [1.0, features["netDiff"], features["homeB2B"],
            -features["awayB2B"], features["momentumDiff"], features["efgDiff"]]


def fit_candidate(train_games: list[dict], std_dev: float, iters: int) -> dict:
    xs = [design_row(g["features"]) for g in train_games]
    ys = [1 if g["actualHomeWin"] else 0 for g in train_games]
    z_coef = fit_probit(xs, ys, lr=0.1, iters=iters)
    coef = [c * std_dev for c in z_coef]
    return {
        "homeCourtAdvantage": round(coef[0], 4),
        "netRatingWeight": round(coef[1], 4),
        "homeB2BPenalty": round(coef[2], 4),
        "awayB2BPenalty": round(coef[3], 4),
        "momentumWeight": round(coef[4], 4),
        "efgWeight": round(coef[5], 4),
        "gameStdDev": std_dev,
    }


def _row_for_frontend(g: dict) -> dict:
    f = g["features"]
    return {"netDiff": f["netDiff"], "homeB2B": f["homeB2B"],
            "awayB2B": f["awayB2B"], "momentumDiff": f["momentumDiff"],
            "efgDiff": f["efgDiff"]}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="階段 0 順序回測（標準函式庫 only）")
    parser.add_argument("--train-csv", default="backend/historical_features_train.csv")
    parser.add_argument("--test-csv", default="backend/historical_features_test.csv")
    parser.add_argument("--base-weights", default="pr5",
                        help="基礎權重：pr5（PR #5 驗證的那組）或權重檔路徑")
    parser.add_argument("--old-weights", default="backend/model_weights.json",
                        help="2026-12-06 舊權重檔（固定對照組）")
    parser.add_argument("--games", type=int, default=336,
                        help="只跑測試集的前 N 場（雲端切片用 100；完整回測用預設 336）")
    parser.add_argument("--fit-iters", type=int, default=3000,
                        help="重訓模擬的 probit 迴歸次數，預設 3000")
    parser.add_argument("--skip-refit-sim", action="store_true",
                        help="跳過重訓模擬（只跑線上學習與對照組）")
    parser.add_argument("--json-out", default=None, help="把完整結果寫成 JSON")
    args = parser.parse_args(argv)

    train_rows = load_feature_rows(args.train_csv)
    test_games = load_feature_rows(args.test_csv)[: args.games]
    base_weights = load_base_weights(args.base_weights)
    old_weights = load_base_weights(args.old_weights)
    print(f"測試集 {len(test_games)} 場（{test_games[0]['date']} ～ {test_games[-1]['date']}），"
          f"訓練集 {len(train_rows)} 場。")
    print(f"基礎權重：{json.dumps(base_weights, ensure_ascii=False)}")

    # ---- η × ρ grid：每天學一次，最後 100 場比 ----
    grid_results: dict[str, dict] = {}
    for eta in ETA_GRID:
        for rho in RHO_GRID:
            params = dict(DEFAULT_PARAMS)
            params["etaZ"] = eta
            params["rho"] = rho
            run = run_daily(test_games, base_weights, params)
            last = test_games[-VALIDATION_WINDOW:]
            last_probs = run["probs"][-VALIDATION_WINDOW:]
            grid_results[f"eta={eta},rho={rho}"] = {
                "last100": window_metrics(last, last_probs),
                "all": window_metrics(test_games, run["probs"]),
                "finalDelta": {k: round(v, 4) for k, v in run["delta"].items()},
            }
    best_key = min(
        grid_results,
        key=lambda k: (grid_results[k]["last100"]["brierScore"]
                       if grid_results[k]["last100"]["brierScore"] is not None else 9),
    )
    print("\nη × ρ grid（最後 100 場）：")
    for key, res in grid_results.items():
        m = res["last100"]
        print(f"  {key}: 準確率 {m['accuracy']}，Brier {m['brierScore']}，logLoss {m['logLoss']}")
    print(f"  最佳組合：{best_key}")

    # ---- 對照組 ----
    fixed_base = window_metrics(
        test_games[-VALIDATION_WINDOW:],
        [probit_prob(base_weights, g["features"])
         for g in test_games[-VALIDATION_WINDOW:]])
    fixed_old = window_metrics(
        test_games[-VALIDATION_WINDOW:],
        [frontend_prob_simple(_row_for_frontend(g), old_weights)
         for g in test_games[-VALIDATION_WINDOW:]])
    print("\n對照組（最後 100 場）：")
    print(f"  固定基礎權重：準確率 {fixed_base['accuracy']}，Brier {fixed_base['brierScore']}，logLoss {fixed_base['logLoss']}")
    print(f"  固定 2026-12-06 舊權重：準確率 {fixed_old['accuracy']}，Brier {fixed_old['brierScore']}，logLoss {fixed_old['logLoss']}")

    best = grid_results[best_key]["last100"]
    brier_gain = (fixed_base["brierScore"] - best["brierScore"]
                  if fixed_base["brierScore"] is not None and best["brierScore"] is not None
                  else None)
    logloss_diff = (best["logLoss"] - fixed_base["logLoss"]
                    if best["logLoss"] is not None and fixed_base["logLoss"] is not None
                    else None)
    go = (brier_gain is not None and brier_gain >= GO_NOGO_BRIER_IMPROVEMENT
          and logloss_diff is not None and logloss_diff <= 0)
    print(f"\n最佳組合 vs 固定基礎權重：Brier 改善 {brier_gain}，logLoss 變化 {logloss_diff}")
    if len(test_games) < 336:
        print(f"注意：這是 {len(test_games)} 場切片，只驗證機制是否正確；"
              "go / no-go 結論要等完整 336 場跑完才有意義。")
    print("判斷標準：最後 100 場 Brier 改善 ≥ 0.005 且 logLoss 不變差才算有增益。")
    print("結論：" + ("GO（有增益）" if go else "NO-GO（無增益：線上學習預設用最小 η 0.01 或關閉微調，只保留手動重訓）"))

    # ---- 關機補學模擬（預設參數） ----
    default_params = dict(DEFAULT_PARAMS)
    default_params["etaZ"] = DEFAULT_ETA
    default_params["rho"] = DEFAULT_RHO
    daily = run_daily(test_games, base_weights, default_params)
    shutdown = run_shutdown(test_games, base_weights, default_params)
    max_weight_diff = max(
        abs(daily["weights"][k] - shutdown["weights"][k]) for k in daily["weights"])
    daily_m = window_metrics(test_games, daily["probs"])
    shutdown_m = window_metrics(test_games, shutdown["probs"])
    print("\n關機補學模擬（每 7 天開一次機，預設 η=0.03、ρ=0.002）：")
    print(f"  天天學：全部 {len(test_games)} 場 準確率 {daily_m['accuracy']}，Brier {daily_m['brierScore']}，logLoss {daily_m['logLoss']}")
    print(f"  7 天補學：全部 {len(test_games)} 場 準確率 {shutdown_m['accuracy']}，Brier {shutdown_m['brierScore']}，logLoss {shutdown_m['logLoss']}")
    print(f"  最終權重最大差異：{max_weight_diff:.2e}"
          + ("（一致，補學順序正確）" if max_weight_diff < 1e-9 else "（差異過大，補算邏輯有 bug，請檢查）"))
    print(f"  動量權重：基礎 {base_weights['momentumWeight']} → 天天學 {daily['weights']['momentumWeight']:.4f}"
          f"（漂移 {daily['weights']['momentumWeight'] - base_weights['momentumWeight']:+.4f}，硬上限 ±0.5）")

    # ---- 重訓模擬 ----
    refit_results: list[dict] = []
    if not args.skip_refit_sim and len(test_games) >= 200:
        # 線上權重以預設參數在該時間點的狀態為準：重跑到第 100 / 200 場。
        online_at: dict[int, dict] = {}
        for point in (100, 200):
            if point < len(test_games):
                online_at[point] = run_daily(
                    test_games[:point], base_weights, default_params)["weights"]
        # run_refit_simulation 需要各時間點的線上權重；簡化起見，
        # 驗證窗的線上對照用「跑到該時間點」的權重。
        refit_results = []
        for point in (100, 200):
            if point >= len(test_games) or len(test_games) - point < VALIDATION_WINDOW:
                continue
            seen = test_games[:point]
            window = test_games[point:point + VALIDATION_WINDOW]
            variants = {
                "all-data": train_rows + seen,
                "recent-two-seasons": [
                    g for g in train_rows + seen
                    if g["season"] in ("2025-26", "2026-27")
                ],
            }
            entry: dict = {"refitAfterGames": point, "trainGames": {}, "variants": {}}
            for name, data in variants.items():
                entry["trainGames"][name] = len(data)
                candidate = fit_candidate(data, base_weights["gameStdDev"], args.fit_iters)
                probs = [frontend_prob_simple(_row_for_frontend(g), candidate)
                         for g in window]
                entry["variants"][name] = {
                    "weights": candidate,
                    "metrics": window_metrics(window, probs),
                }
            entry["onlineWeightsMetrics"] = window_metrics(
                window, [probit_prob(online_at[point], g["features"]) for g in window])
            entry["fixedBaseMetrics"] = window_metrics(
                window, [probit_prob(base_weights, g["features"]) for g in window])
            refit_results.append(entry)
        print("\n重訓模擬（驗證窗 = 重訓後接下來 100 場）：")
        for entry in refit_results:
            print(f"  重訓於第 {entry['refitAfterGames']} 場後：")
            for name, v in entry["variants"].items():
                m = v["metrics"]
                print(f"    {name}（{entry['trainGames'][name]} 場訓練）："
                      f"準確率 {m['accuracy']}，Brier {m['brierScore']}，logLoss {m['logLoss']}")
            om = entry["onlineWeightsMetrics"]
            fm = entry["fixedBaseMetrics"]
            print(f"    當時線上權重：準確率 {om['accuracy']}，Brier {om['brierScore']}，logLoss {om['logLoss']}")
            print(f"    固定基礎權重：準確率 {fm['accuracy']}，Brier {fm['brierScore']}，logLoss {fm['logLoss']}")
    elif not args.skip_refit_sim:
        print("\n重訓模擬：場數不足（需要至少 200 場，驗證窗 100 場），已跳過。")

    result = {
        "games": len(test_games),
        "dateRange": [test_games[0]["date"], test_games[-1]["date"]],
        "grid": grid_results,
        "bestCombo": best_key,
        "fixedBaseLast100": fixed_base,
        "fixedOldLast100": fixed_old,
        "brierGainVsFixedBase": brier_gain,
        "logLossDiffVsFixedBase": logloss_diff,
        "goNoGo": "GO" if go else "NO-GO",
        "shutdownSimulation": {
            "dailyAll": daily_m,
            "shutdownAll": shutdown_m,
            "maxWeightDiff": max_weight_diff,
            "finalWeightsDaily": {k: round(v, 6) for k, v in daily["weights"].items()},
            "finalWeightsShutdown": {k: round(v, 6) for k, v in shutdown["weights"].items()},
        },
        "refitSimulation": refit_results,
    }
    if args.json_out:
        with open(args.json_out, "w", encoding="utf-8") as f:
            json.dump(result, f, ensure_ascii=False, indent=2)
        print(f"\n完整結果已寫入：{args.json_out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
