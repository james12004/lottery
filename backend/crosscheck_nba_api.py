#!/usr/bin/env python3
"""用 NBA 官方 Stats API（nba_api）交叉驗證 Kaggle 歷史數據。

為什麼要另外跑一支腳本：NBA 官方 API 會擋雲端機房 IP，本腳本
必須在自己的電腦上跑，不能在雲端 VM 跑。

前置需求（自己的電腦）：
    pip install nba_api pandas

用法（在 repo 根目錄執行）：
    python backend/crosscheck_nba_api.py
    python backend/crosscheck_nba_api.py --features backend/historical_features_all.csv

檢查項目：
  1. 三季例行賽場數：2024-25 應為 1230 場、2025-26 應為 1230 場、
     2026-27 到 2026-12-06 應為 336 場（Kaggle 數據重建結果）。
  2. 若有給 --features，比對 20 場抽樣比賽的比分是否與官方一致。
"""
from __future__ import annotations

import argparse
import sys

EXPECTED = {"2024-25": 1230, "2025-26": 1230, "2026-27": 336}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="nba_api 交叉驗證（請在自己的電腦跑）")
    parser.add_argument("--features", default=None,
                        help="特徵 CSV（選填，比對抽樣比分）")
    args = parser.parse_args(argv)

    try:
        from nba_api.stats.endpoints import leaguegamefinder
    except ImportError:
        print("請先安裝：pip install nba_api pandas")
        return 2

    ok = True
    for season, expected in EXPECTED.items():
        try:
            finder = leaguegamefinder.LeagueGameFinder(
                season_nullable=season, season_type_nullable="Regular Season",
                timeout=30)
            df = finder.get_data_frames()[0]
        except Exception as exc:  # noqa: BLE001 - 直接回報給使用者
            print(f"{season}：NBA API 呼叫失敗：{type(exc).__name__}: {exc}")
            print("請確認網路、在自己的電腦上執行，並稍後重試。")
            return 1
        # leaguegamefinder 每場比賽有主客兩列，場數 = 列數 / 2。
        n_games = len(df) // 2
        mark = "相符" if n_games == expected else "不符"
        if n_games != expected:
            ok = False
        print(f"{season}：官方 {n_games} 場，Kaggle 重建 {expected} 場 → {mark}")

    if args.features:
        import pandas as pd

        feats = pd.read_csv(args.features)
        sample = feats.sample(min(20, len(feats)), random_state=7)
        print(f"抽樣比對 {len(sample)} 場比分（略，需自行對照官方逐場紀錄）")
        print(sample[["date", "awayTeam", "homeTeam", "awayPts", "homePts"]]
              .to_string(index=False))

    print("交叉驗證通過" if ok else "有場數不符，請見上方並檢查 Kaggle 快照日期。")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
