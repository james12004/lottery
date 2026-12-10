#!/usr/bin/env python3
"""線上學習的 Python 對照實作（與 src/lib/probability/onlineUpdate.ts 同一套數學）。

用途：
  * 重訓腳本（refit_cycle.py）用它重播 delta、合併出「線上權重」。
  * 交叉驗證：TS 版與 Python 版用同一組測試向量算出的 delta
    必須一致到 1e-9（見 --check-vectors）。
  * 換電腦時，用匯出的預測紀錄 JSON 重算 delta 還原。

只用 Python 標準函式庫。演算法與保護機制見 onlineUpdate.ts 的註解：
probit SGD、梯度截斷 |g| ≤ 2、正則化拉回 ρ、硬上限、新賽季前 30 場 η 減半。
"""
from __future__ import annotations

import argparse
import json
import math
import sys

ONLINE_LEARNING_STORAGE_KEY = "nba-online-weights-v1"

WEIGHT_KEYS = [
    "homeCourtAdvantage",
    "netRatingWeight",
    "homeB2BPenalty",
    "awayB2BPenalty",
    "momentumWeight",
    "efgWeight",
]

DEFAULT_PARAMS = {
    "etaZ": 0.03,
    "gradClip": 2.0,
    "rho": 0.002,
    "caps": {
        "homeCourtAdvantage": 0.5,
        "netRatingWeight": 0.2,
        "homeB2BPenalty": 1.0,
        "awayB2BPenalty": 1.0,
        # 動量權重在重訓時符號翻轉過（共線性），上限收緊。
        "momentumWeight": 0.5,
        "efgWeight": 0.05,
    },
    "warmupGames": 30,
}


def zero_delta() -> dict:
    return {k: 0.0 for k in WEIGHT_KEYS}


def empty_state(base_version: str) -> dict:
    return {
        "baseVersion": base_version,
        "delta": zero_delta(),
        "updatedGames": 0,
        "updatedAt": None,
        "frozen": [],
        "rollbackCount": 0,
        "lastRollbackAt": None,
        "seasonGames": {},
    }


def norm_cdf(x: float) -> float:
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def norm_pdf(x: float) -> float:
    if not math.isfinite(x) or abs(x) > 10:
        return 0.0
    return math.exp(-0.5 * x * x) / math.sqrt(2.0 * math.pi)


def feature_vector(f: dict) -> list:
    return [1.0, f["netDiff"], f["homeB2B"], -f["awayB2B"], f["momentumDiff"], f["efgDiff"]]


def probit_z(weights: dict, features: dict) -> float:
    x = feature_vector(features)
    w = [weights[k] for k in WEIGHT_KEYS]
    spread = sum(wi * xi for wi, xi in zip(w, x))
    return spread / weights["gameStdDev"]


def probit_prob(weights: dict, features: dict) -> float:
    return min(0.995, max(0.005, norm_cdf(probit_z(weights, features))))


def apply_delta(base: dict, delta: dict) -> dict:
    out = dict(base)
    for k in WEIGHT_KEYS:
        out[k] = base[k] + delta[k]
    return out


def _clipped_gradient(z: float, actual_home_win: bool, grad_clip: float) -> float:
    phi = norm_pdf(z)
    cdf = norm_cdf(z)
    if actual_home_win:
        g = phi / cdf if cdf > 1e-10 else grad_clip
    else:
        g = -phi / (1.0 - cdf) if 1.0 - cdf > 1e-10 else -grad_clip
    return min(grad_clip, max(-grad_clip, g))


def online_step(weights: dict, features: dict, actual_home_win: bool,
                params: dict = DEFAULT_PARAMS, eta_scale: float = 1.0) -> dict:
    """一場比賽的線上更新步長（6 個權重的變化量，分數尺度）。"""
    x = feature_vector(features)
    z = probit_z(weights, features)
    g = _clipped_gradient(z, actual_home_win, params["gradClip"])
    norm_sq = sum(v * v for v in x)
    scale = (params["etaZ"] * eta_scale * weights["gameStdDev"] * g) / norm_sq
    return {k: scale * x[i] for i, k in enumerate(WEIGHT_KEYS)}


def apply_step_to_delta(delta: dict, step: dict, params: dict = DEFAULT_PARAMS) -> tuple:
    """加上步長 → 正則化拉回 → 硬上限凍結。回傳 (新 delta, 觸頂權重項)。"""
    nxt = {}
    for k in WEIGHT_KEYS:
        v = (delta[k] + step[k]) * (1 - params["rho"])
        cap = params["caps"][k]
        nxt[k] = min(cap, max(-cap, v))
    frozen = [k for k in WEIGHT_KEYS if abs(nxt[k]) >= params["caps"][k] - 1e-9]
    return nxt, frozen


def season_of_date(date: str) -> str:
    """NBA 賽季：10–12 月開季是 YYYY-(YY+1)，1–6 月是 (YY-1)-YY。"""
    try:
        year, month, _ = (int(p) for p in date.split("-"))
    except (ValueError, AttributeError):
        return ""
    if month >= 10:
        return f"{year}-{str((year + 1) % 100).zfill(2)}"
    return f"{year - 1}-{str(year % 100).zfill(2)}"


def _is_learnable(game: dict) -> bool:
    return (
        game.get("status") == "settled"
        and isinstance(game.get("actualHomeWin"), bool)
        and isinstance(game.get("features"), dict)
        and not game.get("learned")
    )


def catch_up(games: list, base_weights: dict, params: dict = DEFAULT_PARAMS,
             state: dict | None = None, from_empty: bool = False) -> tuple:
    """補算：把還沒學過的已結算比賽，按日期順序一場一場學起來。

    回傳 (新狀態, 學到的比賽 id 清單)。from_empty 為 True 時忽略
    learned 標記、從空狀態重算（重播）。
    """
    base_version = (state or {}).get("baseVersion", "")
    if state is None or from_empty:
        state = empty_state(base_version)
    ordered = sorted(
        [g for g in games if (
            (g.get("status") == "settled"
             and isinstance(g.get("actualHomeWin"), bool)
             and isinstance(g.get("features"), dict))
            if from_empty else _is_learnable(g)
        )],
        key=lambda g: (str(g.get("date", "")), str(g.get("id", ""))),
    )
    # 同一場比賽只學一次：匯出檔萬一有重複 id，留第一筆。
    seen_ids: set = set()
    deduped = []
    for g in ordered:
        gid = g.get("id")
        if gid in seen_ids:
            continue
        seen_ids.add(gid)
        deduped.append(g)
    ordered = deduped
    delta = dict(zero_delta() if from_empty else state["delta"])
    frozen = [] if from_empty else list(state.get("frozen", []))
    updated_games = 0 if from_empty else state.get("updatedGames", 0)
    season_counts = {} if from_empty else dict(state.get("seasonGames", {}))
    learned_ids = []
    for g in ordered:
        season = g.get("season") or season_of_date(str(g.get("date", "")))
        count = season_counts.get(season, 0)
        season_counts[season] = count + 1
        eta_scale = 0.5 if count < params["warmupGames"] else 1.0
        effective = apply_delta(base_weights, delta)
        step = online_step(effective, g["features"], g["actualHomeWin"], params, eta_scale)
        delta, frozen = apply_step_to_delta(delta, step, params)
        updated_games += 1
        learned_ids.append(g["id"])
    new_state = dict(state)
    from datetime import datetime, timezone
    new_state.update({
        "baseVersion": state.get("baseVersion", base_version),
        "delta": delta,
        "updatedGames": updated_games,
        "updatedAt": (datetime.now(timezone.utc).isoformat() if learned_ids
                      else state.get("updatedAt")),
        "frozen": frozen,
        "rollbackCount": 0 if from_empty else state.get("rollbackCount", 0),
        "lastRollbackAt": None if from_empty else state.get("lastRollbackAt"),
        "seasonGames": season_counts,
    })
    return new_state, learned_ids


def replay(games: list, base_weights: dict, params: dict = DEFAULT_PARAMS,
           base_version: str = "") -> dict:
    """重播：從空狀態出發，把所有已結算、有特徵的比賽重算一次，還原 delta。"""
    state, _ = catch_up(games, base_weights, params, empty_state(base_version), from_empty=True)
    return state


def _clamp_prob(p: float) -> float:
    return min(0.999, max(0.001, p))


def rolling_metrics(games: list, weights: dict) -> dict:
    settled = [g for g in games if g.get("status") == "settled"
               and isinstance(g.get("actualHomeWin"), bool)
               and isinstance(g.get("features"), dict)]
    if not settled:
        return {"n": 0, "accuracy": None, "brierScore": None, "logLoss": None}
    correct = 0
    brier_sum = 0.0
    logloss_sum = 0.0
    for g in settled:
        p = _clamp_prob(probit_prob(weights, g["features"]))
        y = 1 if g["actualHomeWin"] else 0
        if (p >= 0.5) == bool(y):
            correct += 1
        brier_sum += (p - y) ** 2
        logloss_sum += -(y * math.log(p) + (1 - y) * math.log(1 - p))
    n = len(settled)
    return {"n": n, "accuracy": correct / n,
            "brierScore": brier_sum / n, "logLoss": logloss_sum / n}


def check_rollback(games: list, base_weights: dict, state: dict,
                   params: dict = DEFAULT_PARAMS) -> dict:
    """自動退回檢查：最近 50 場線上權重 Brier 差 >0.01 且 logLoss 差 >0.02 才退回。"""
    with_features = [g for g in games if g.get("status") == "settled"
                     and isinstance(g.get("actualHomeWin"), bool)
                     and isinstance(g.get("features"), dict)]
    recent = sorted(with_features, key=lambda g: (str(g.get("date", "")), str(g.get("id", ""))))[-50:]
    online = rolling_metrics(recent, apply_delta(base_weights, state["delta"]))
    base = rolling_metrics(recent, base_weights)
    should = (
        len(recent) >= 20
        and online["brierScore"] is not None and base["brierScore"] is not None
        and online["logLoss"] is not None and base["logLoss"] is not None
        and online["brierScore"] - base["brierScore"] > 0.01
        and online["logLoss"] - base["logLoss"] > 0.02
    )
    return {"shouldRollback": should, "online": online, "base": base}


# 與 onlineUpdate.test.ts 共用的測試向量：5 場比賽、舊權重當基礎、
# 預設參數、從空狀態開始。兩邊算出的最終 delta 必須一致到 1e-9。
TEST_VECTOR_GAMES = [
    {"id": "g1@2026-12-01", "date": "2026-12-01", "season": "2026-27",
     "status": "settled", "actualHomeWin": True,
     "features": {"netDiff": 5.0, "homeB2B": 0, "awayB2B": 0, "momentumDiff": 0.2, "efgDiff": 2.0}},
    {"id": "g2@2026-12-02", "date": "2026-12-02", "season": "2026-27",
     "status": "settled", "actualHomeWin": False,
     "features": {"netDiff": -3.0, "homeB2B": 1, "awayB2B": 0, "momentumDiff": -0.1, "efgDiff": -1.5}},
    {"id": "g3@2026-12-03", "date": "2026-12-03", "season": "2026-27",
     "status": "settled", "actualHomeWin": True,
     "features": {"netDiff": 8.0, "homeB2B": 0, "awayB2B": 1, "momentumDiff": 0.4, "efgDiff": 4.0}},
    {"id": "g4@2026-12-04", "date": "2026-12-04", "season": "2026-27",
     "status": "settled", "actualHomeWin": False,
     "features": {"netDiff": 1.0, "homeB2B": 0, "awayB2B": 0, "momentumDiff": 0.0, "efgDiff": 0.5}},
    {"id": "g5@2026-12-05", "date": "2026-12-05", "season": "2026-27",
     "status": "settled", "actualHomeWin": True,
     "features": {"netDiff": -6.0, "homeB2B": 0, "awayB2B": 1, "momentumDiff": -0.3, "efgDiff": -3.0}},
]

TEST_VECTOR_BASE_WEIGHTS = {
    "homeCourtAdvantage": 1.93, "netRatingWeight": 0.575,
    "homeB2BPenalty": -2.64, "awayB2BPenalty": -0.6,
    "momentumWeight": 1.53, "efgWeight": 0.02, "gameStdDev": 11.5,
}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="線上學習 Python 對照實作：重播 delta / 檢查測試向量")
    parser.add_argument("--check-vectors", action="store_true",
                        help="用共用測試向量算最終 delta 並印出（與 TS 版比對用）")
    parser.add_argument("--replay", metavar="HISTORY_JSON",
                        help="用匯出的預測紀錄 JSON 重播 delta 並印出")
    parser.add_argument("--base-weights", default="backend/model_weights.json",
                        help="基礎權重檔，預設 backend/model_weights.json")
    args = parser.parse_args(argv)

    if args.check_vectors:
        state, learned = catch_up(
            TEST_VECTOR_GAMES, TEST_VECTOR_BASE_WEIGHTS,
            DEFAULT_PARAMS, empty_state("test-vector"), from_empty=True)
        print(f"測試向量：{len(learned)} 場，學到的 delta：")
        print(json.dumps(state["delta"], ensure_ascii=False, indent=2))
        return 0

    if args.replay:
        with open(args.replay, encoding="utf-8") as f:
            data = json.load(f)
        records = data if isinstance(data, list) else data.get("records", [])
        with open(args.base_weights, encoding="utf-8") as f:
            base_data = json.load(f)
        base = base_data["weights"]
        base_version = base_data.get("baseVersion", "")
        state = replay(records, base, DEFAULT_PARAMS, base_version)
        exported = data.get("onlineLearning") if isinstance(data, dict) else None
        print(f"重播 {state['updatedGames']} 場，重算出的 delta：")
        print(json.dumps(state["delta"], ensure_ascii=False, indent=2))
        if isinstance(exported, dict) and isinstance(exported.get("delta"), dict):
            diffs = {k: abs(state["delta"][k] - float(exported["delta"].get(k, 0.0)))
                     for k in WEIGHT_KEYS}
            max_diff = max(diffs.values())
            print(f"與匯出檔裡的 delta 比對：最大誤差 {max_diff:.2e}"
                  + ("（一致）" if max_diff < 1e-9 else "（不一致，請檢查）"))
        return 0

    parser.print_help()
    return 2


if __name__ == "__main__":
    sys.exit(main())
