#!/usr/bin/env python3
"""從 Kaggle eoinamoore 歷史 NBA 數據集重建訓練特徵。

資料來源：Kaggle `eoinamoore/historical-nba-data-and-player-box-scores`
（公開數據集，2026-12-10 下載，不需登入；快照日期見輸出 CSV 的
snapshotDate 欄位與 backend/HISTORICAL_RETRAIN_REPORT.md）。
來源數據本身（Games.csv、TeamStatistics.csv）體積大，不進 repo；
本腳本只產出衍生特徵 CSV。

用法（在 repo 根目錄執行，需 pandas）：
    python backend/build_historical_features.py \
        --games /path/to/Games.csv \
        --team-stats /path/to/TeamStatistics.csv \
        --out-dir backend

產出：
    backend/historical_features_all.csv    全數比賽（2024-25、2025-26、2026-27 到 2026-12-06）
    backend/historical_features_train.csv  訓練用：2024-25＋2025-26
    backend/historical_features_test.csv   測試用：2026-27 到 2026-12-06

特徵定義（與 backend/train.py --refit-weights 與前端
src/lib/probability/situationalModel.ts 的口徑一致）：
  * 只收例行賽。2024 年 NBA Cup 決賽（gameId 62400001）在 Kaggle 資料
    裡被誤標為 Regular Season，但該場不計入例行賽戰績，明確排除。
  * 鐵律：所有特徵只能用「比賽日期之前」的比賽計算（同一天稍早的
    比賽也不算），避免未來資料洩漏。
  * netDiff：主隊賽前 Net Rating 減客隊，再乘上節奏係數（平均 pace/100）。
    Net Rating = 100 * 得分 / 回合數，回合數用 Dean Oliver 估算式
    FGA - ORB + TOV + 0.44*FTA（取主客兩隊估算值的平均）。
    累計範圍是「本季開季至今」，開季先驗為上季季末數據，權重相當於
    10 場比賽（隨本季比賽增加自然稀釋）。
  * momentumDiff：主隊近 10 場勝率減客隊（-1 ~ 1）。近 10 場可跨季；
    場次不足 10 場時以 (勝場 + 2.5) / (場次 + 5) 向 0.5 收縮。
  * efgDiff：主隊賽前累計 eFG% 減客隊（百分點），eFG% =
    (FGM + 0.5*3PM) / FGA * 100，同樣以本季累計＋上季先驗計算。
  * homeB2B / awayB2B：該隊在比賽前一天有無出賽（任何正式比賽，
    含 NBA Cup 分組賽；季前賽與明星賽不算）。
  * predictedHomeWinProb：用現行舊權重、前端公式算出的賽前主隊勝率
    （含主場優勢、高原加成、四因子微調），供 train.py 校準與驗證對照。

前置需求：pandas（pip install pandas）。
"""
from __future__ import annotations

import argparse
import math
import os
import sys
from collections import deque
from datetime import date

import pandas as pd

# Kaggle 數據集裡 NBA 官方球隊 ID 對照（2024-27 年 30 隊皆適用）。
TEAM_ABBR = {
    1610612737: "ATL", 1610612738: "BOS", 1610612739: "CLE",
    1610612740: "NOP", 1610612741: "CHI", 1610612742: "DAL",
    1610612743: "DEN", 1610612744: "GSW", 1610612745: "HOU",
    1610612746: "LAC", 1610612747: "LAL", 1610612748: "MIA",
    1610612749: "MIL", 1610612750: "MIN", 1610612751: "BKN",
    1610612752: "NYK", 1610612753: "ORL", 1610612754: "IND",
    1610612755: "PHI", 1610612756: "PHX", 1610612757: "POR",
    1610612758: "SAC", 1610612759: "SAS", 1610612760: "OKC",
    1610612761: "TOR", 1610612762: "UTA", 1610612763: "MEM",
    1610612764: "WAS", 1610612765: "DET", 1610612766: "CHA",
}
# 高原主場加成（分），與 src/data/teams.ts 一致。
ALTITUDE_BONUS = {"DEN": 1.0, "UTA": 0.5}

# 現行舊權重（backend/model_weights.json，2026-12-06 訓練）。
OLD_WEIGHTS = {
    "homeCourtAdvantage": 1.93,
    "netRatingWeight": 0.575,
    "homeB2BPenalty": -2.64,
    "awayB2BPenalty": -0.6,
    "momentumWeight": 1.53,
    "efgWeight": 0.02,
    "gameStdDev": 11.5,
}
# 開季先驗權重（相當於幾場比賽）與動能收縮先驗。
PRIOR_GAMES = 10
MOMENTUM_PRIOR_GAMES = 5
MOMENTUM_PRIOR_WIN_PCT = 0.5

# 排除：2024 NBA Cup 決賽在 Kaggle 資料裡被誤標為 Regular Season，
# 但該場不計入例行賽戰績（2025 年決賽標示正確，已被 gameType 過濾）。
EXCLUDE_GAME_IDS = {62400001}
# 目標賽季與測試集截止日（與原始權重 trainedAt 2026-12-06 對齊）。
TARGET_SEASONS = ("2024-25", "2025-26", "2026-27")
TEST_CUTOFF = date(2026, 12, 6)
SNAPSHOT_DATE = "2026-12-10"


def season_of(d: date) -> str | None:
    if date(2023, 10, 1) <= d < date(2024, 7, 1):
        return "2023-24"
    if date(2024, 10, 1) <= d < date(2025, 7, 1):
        return "2024-25"
    if date(2025, 10, 1) <= d < date(2026, 7, 1):
        return "2025-26"
    if date(2026, 10, 1) <= d < date(2027, 7, 1):
        return "2026-27"
    return None


def norm_cdf(x: float) -> float:
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def clamp(p: float, lo: float = 0.005, hi: float = 0.995) -> float:
    return min(hi, max(lo, p))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="重建歷史訓練特徵（Kaggle eoinamoore）")
    parser.add_argument("--games", required=True, help="Kaggle Games.csv 路徑")
    parser.add_argument("--team-stats", required=True, help="Kaggle TeamStatistics.csv 路徑")
    parser.add_argument("--out-dir", default="backend", help="輸出目錄，預設 backend")
    args = parser.parse_args(argv)

    games = pd.read_csv(args.games, low_memory=False)
    games["gameDate"] = pd.to_datetime(games["gameDate"]).dt.date
    stats = pd.read_csv(args.team_stats, low_memory=False)
    stats["gameDate"] = pd.to_datetime(stats["gameDate"]).dt.date
    # 排除 teamId=0 的空白佔位列。
    stats = stats[stats["teamId"].notna() & (stats["teamId"] != 0)].copy()

    # B2B 判定用：每隊出賽日期（任何正式比賽；季前賽、明星賽除外）。
    played = games[~games["gameType"].isin(["Preseason", "All-Star Game"])]
    played_dates: dict[int, set[date]] = {}
    for tid, grp in played.groupby("hometeamId"):
        played_dates.setdefault(int(tid), set()).update(grp["gameDate"])
    for tid, grp in played.groupby("awayteamId"):
        played_dates.setdefault(int(tid), set()).update(grp["gameDate"])

    # 目標比賽：例行賽、排除誤標的盃賽決賽。
    target = games[
        (games["gameType"] == "Regular Season")
        & (~games["gameId"].isin(EXCLUDE_GAME_IDS))
    ].copy()
    target["season"] = target["gameDate"].apply(season_of)
    # 從 2023-24 季開始跑（當 2024-25 的先驗與近 10 場窗口），
    # 但只輸出 2024-25 之後的比賽。
    target = target[target["season"].isin(["2023-24"] + list(TARGET_SEASONS))]
    target = target.sort_values(["gameDate", "gameId"]).reset_index(drop=True)

    # 每隊每場的 box score（取主客兩列），算出回合數等衍生欄位。
    stats = stats[stats["gameId"].isin(set(target["gameId"]))].copy()
    stats["poss_own"] = (
        stats["fieldGoalsAttempted"] - stats["reboundsOffensive"]
        + stats["turnovers"] + 0.44 * stats["freeThrowsAttempted"]
    )
    stats["n_ot"] = stats["ot2Points"].notna().astype(int) * 2 + (
        stats["ot1Points"].notna() & stats["ot2Points"].isna()
    ).astype(int)
    stats["minutes"] = 240 + 25 * stats["n_ot"]

    # 每場比賽取主客兩隊的列，算出比賽回合數（兩隊估算值平均）。
    by_game: dict[int, dict] = {}
    for gid, grp in stats.groupby("gameId"):
        rows = {bool(r["home"]): r for _, r in grp.iterrows()}
        if True not in rows or False not in rows:
            continue
        h, a = rows[True], rows[False]
        poss = (float(h["poss_own"]) + float(a["poss_own"])) / 2.0
        by_game[int(gid)] = {
            "home": {
                "teamId": int(h["teamId"]), "pts": float(h["teamScore"]),
                "opp_pts": float(h["opponentScore"]), "poss": poss,
                "minutes": float(h["minutes"]), "fga": float(h["fieldGoalsAttempted"]),
                "fgm": float(h["fieldGoalsMade"]), "fg3m": float(h["threePointersMade"]),
                "fta": float(h["freeThrowsAttempted"]), "orb": float(h["reboundsOffensive"]),
                "opp_drb": float(a["reboundsDefensive"]), "tov": float(h["turnovers"]),
                "win": 1 if float(h["teamScore"]) > float(h["opponentScore"]) else 0,
            },
            "away": {
                "teamId": int(a["teamId"]), "pts": float(a["teamScore"]),
                "opp_pts": float(a["opponentScore"]), "poss": poss,
                "minutes": float(a["minutes"]), "fga": float(a["fieldGoalsAttempted"]),
                "fgm": float(a["fieldGoalsMade"]), "fg3m": float(a["threePointersMade"]),
                "fta": float(a["freeThrowsAttempted"]), "orb": float(a["reboundsOffensive"]),
                "opp_drb": float(h["reboundsDefensive"]), "tov": float(a["turnovers"]),
                "win": 1 if float(a["teamScore"]) > float(h["opponentScore"]) else 0,
            },
        }

    # 每隊每季的季末總和（當作下季開季先驗）。
    season_totals: dict[tuple[int, str], dict] = {}
    # 用比賽表帶賽季重新彙總。
    game_season = dict(zip(target["gameId"], target["season"]))
    for gid, sides in by_game.items():
        season = game_season.get(int(gid))
        if season is None:
            continue
        for side in ("home", "away"):
            s = sides[side]
            key = (s["teamId"], season)
            tot = season_totals.setdefault(key, {
                "pts": 0.0, "opp_pts": 0.0, "poss": 0.0, "minutes": 0.0,
                "fga": 0.0, "fgm": 0.0, "fg3m": 0.0, "fta": 0.0,
                "orb": 0.0, "opp_drb": 0.0, "tov": 0.0, "games": 0,
            })
            for k in tot:
                if k == "games":
                    tot[k] += 1
                else:
                    tot[k] += s[k]

    def prev_season(season: str) -> str:
        y = int(season[:4])
        return f"{y - 1}-{str(y)[2:]}"

    def team_stats_before(team_id: int, season: str, current: dict) -> dict:
        """回傳該隊賽前累計數據（本季至今＋上季先驗）。"""
        prior = season_totals.get((team_id, prev_season(season)))
        eff = dict(current)
        if prior and prior["games"] > 0:
            scale = PRIOR_GAMES / prior["games"]
            for k in eff:
                if k != "games":
                    eff[k] += prior[k] * scale
            eff["games"] += PRIOR_GAMES
        return eff

    def derive(eff: dict) -> dict:
        poss = eff["poss"] if eff["poss"] > 0 else 1.0
        fga = eff["fga"] if eff["fga"] > 0 else 1.0
        return {
            "net": 100.0 * (eff["pts"] - eff["opp_pts"]) / poss,
            "pace": 240.0 * eff["poss"] / eff["minutes"] if eff["minutes"] > 0 else 100.0,
            "efg": 100.0 * (eff["fgm"] + 0.5 * eff["fg3m"]) / fga,
            "tov": 100.0 * eff["tov"] / poss,
            "orb": 100.0 * eff["orb"] / (eff["orb"] + eff["opp_drb"])
            if (eff["orb"] + eff["opp_drb"]) > 0 else 25.0,
            "ftr": 100.0 * eff["fta"] / fga,
        }

    # 依日期順序跑比賽，維護每隊本季累計與近 10 場窗口。
    running: dict[int, dict] = {}
    last10: dict[int, deque] = {}
    out_rows: list[dict] = []
    skipped = 0
    for _, g in target.iterrows():
        gid = int(g["gameId"])
        season = str(g["season"])
        d: date = g["gameDate"]
        if gid not in by_game:
            skipped += 1
            continue
        sides = by_game[gid]
        h_id, a_id = sides["home"]["teamId"], sides["away"]["teamId"]
        h_abbr, a_abbr = TEAM_ABBR.get(h_id, str(h_id)), TEAM_ABBR.get(a_id, str(a_id))
        cur_h = running.setdefault(h_id, {"season": season, "sums": {
            "pts": 0.0, "opp_pts": 0.0, "poss": 0.0, "minutes": 0.0,
            "fga": 0.0, "fgm": 0.0, "fg3m": 0.0, "fta": 0.0,
            "orb": 0.0, "opp_drb": 0.0, "tov": 0.0, "games": 0}})
        cur_a = running.setdefault(a_id, {"season": season, "sums": {
            "pts": 0.0, "opp_pts": 0.0, "poss": 0.0, "minutes": 0.0,
            "fga": 0.0, "fgm": 0.0, "fg3m": 0.0, "fta": 0.0,
            "orb": 0.0, "opp_drb": 0.0, "tov": 0.0, "games": 0}})
        # 換季時歸零本季累計（先驗改由上季季末總和提供）。
        for cur in (cur_h, cur_a):
            if cur["season"] != season:
                cur["season"] = season
                for k in cur["sums"]:
                    cur["sums"][k] = 0.0
        h_eff = team_stats_before(h_id, season, cur_h["sums"])
        a_eff = team_stats_before(a_id, season, cur_a["sums"])
        h_d, a_d = derive(h_eff), derive(a_eff)
        h_wins = last10.setdefault(h_id, deque(maxlen=10))
        a_wins = last10.setdefault(a_id, deque(maxlen=10))
        h_l10 = (sum(h_wins) + MOMENTUM_PRIOR_GAMES * MOMENTUM_PRIOR_WIN_PCT) / (
            len(h_wins) + MOMENTUM_PRIOR_GAMES)
        a_l10 = (sum(a_wins) + MOMENTUM_PRIOR_GAMES * MOMENTUM_PRIOR_WIN_PCT) / (
            len(a_wins) + MOMENTUM_PRIOR_GAMES)
        from datetime import timedelta
        prev_day = d - timedelta(days=1)
        h_b2b = 1 if prev_day in played_dates.get(h_id, set()) else 0
        a_b2b = 1 if prev_day in played_dates.get(a_id, set()) else 0

        pace_factor = ((h_d["pace"] + a_d["pace"]) / 2.0) / 100.0
        net_diff = (h_d["net"] - a_d["net"]) * pace_factor
        mom_diff = h_l10 - a_l10
        efg_diff = h_d["efg"] - a_d["efg"]

        # 舊模型賽前預測（前端公式，含四因子微調與高原加成）。
        w = OLD_WEIGHTS
        base_net = net_diff * w["netRatingWeight"]
        hca = w["homeCourtAdvantage"] + ALTITUDE_BONUS.get(h_abbr, 0.0)
        rest = (w["homeB2BPenalty"] if h_b2b else 0.0) - (w["awayB2BPenalty"] if a_b2b else 0.0)
        mom = mom_diff * w["momentumWeight"]
        ff = (efg_diff * w["efgWeight"]
              + (a_d["tov"] - h_d["tov"]) * 0.14
              + (h_d["orb"] - a_d["orb"]) * 0.08
              + (h_d["ftr"] - a_d["ftr"]) * 0.05)
        ff = max(-2.5, min(2.5, ff))
        spread = base_net + hca + rest + mom + ff
        p_old = clamp(norm_cdf(spread / w["gameStdDev"]))

        home_pts, away_pts = float(g["homeScore"]), float(g["awayScore"])
        row = {
            "date": d.isoformat(), "season": season, "game_id": gid,
            "awayTeam": a_abbr, "homeTeam": h_abbr,
            "awayPts": int(away_pts), "homePts": int(home_pts),
            "predictedHomeWinProb": round(p_old, 4),
            "actualHomeWin": 1 if home_pts > away_pts else 0,
            "projectedSpread": round(spread, 2),
            "netDiff": round(net_diff, 4),
            "homeB2B": h_b2b, "awayB2B": a_b2b,
            "momentumDiff": round(mom_diff, 4),
            "efgDiff": round(efg_diff, 4),
            # 稽核欄位（train.py 會忽略，驗證與人工抽查用）。
            "homeNet": round(h_d["net"], 2), "awayNet": round(a_d["net"], 2),
            "homePace": round(h_d["pace"], 2), "awayPace": round(a_d["pace"], 2),
            "homeLast10": round(h_l10, 3), "awayLast10": round(a_l10, 3),
            "homeEfg": round(h_d["efg"], 2), "awayEfg": round(a_d["efg"], 2),
            "homeTov": round(h_d["tov"], 2), "awayTov": round(a_d["tov"], 2),
            "homeOrb": round(h_d["orb"], 2), "awayOrb": round(a_d["orb"], 2),
            "homeFtr": round(h_d["ftr"], 2), "awayFtr": round(a_d["ftr"], 2),
            "homeGamesPrior": int(cur_h["sums"]["games"]),
            "awayGamesPrior": int(cur_a["sums"]["games"]),
            "source": "kaggle:eoinamoore/historical-nba-data-and-player-box-scores",
            "snapshotDate": SNAPSHOT_DATE,
        }
        if season in TARGET_SEASONS:
            out_rows.append(row)

        # 更新狀態：本季累計＋近 10 場窗口。
        for team_id, side, cur, wins in (
            (h_id, "home", cur_h, h_wins), (a_id, "away", cur_a, a_wins)):
            s = sides[side]
            for k in cur["sums"]:
                if k == "games":
                    cur["sums"][k] += 1
                else:
                    cur["sums"][k] += s[k]
            wins.append(s["win"])

    df = pd.DataFrame(out_rows)
    os.makedirs(args.out_dir, exist_ok=True)
    all_path = os.path.join(args.out_dir, "historical_features_all.csv")
    train_path = os.path.join(args.out_dir, "historical_features_train.csv")
    test_path = os.path.join(args.out_dir, "historical_features_test.csv")
    df.to_csv(all_path, index=False)
    train_df = df[df["season"].isin(["2024-25", "2025-26"])]
    test_df = df[(df["season"] == "2026-27") & (df["date"] <= TEST_CUTOFF.isoformat())]
    train_df.to_csv(train_path, index=False)
    test_df.to_csv(test_path, index=False)
    print(f"輸出 {len(df)} 場（跳過缺 box score：{skipped} 場）")
    print(f"  訓練：{len(train_df)} 場（2024-25＋2025-26）-> {train_path}")
    print(f"  測試：{len(test_df)} 場（2026-27 到 {TEST_CUTOFF}）-> {test_path}")
    print(f"  全部：{len(df)} 場 -> {all_path}")
    print(f"各季場數：\n{df.groupby('season').size().to_string()}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
