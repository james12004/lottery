#!/usr/bin/env python3
"""把 App「預測紀錄」頁匯出的 JSON 轉成 train.py 吃的 CSV。

為什麼需要轉換：瀏覽器裡的預測紀錄是 JSON，特徵值包在每筆紀錄的
features 物件裡；train.py 雖然也讀 JSON（會展開 features），但重訓
流程（refit_cycle.py）習慣用 CSV 當中間格式，方便人工檢查、合併
Kaggle 補充檔（--extra-csv），也方便用試算表打開看。

轉換後的 CSV 欄位與 backend/historical_features_*.csv 的訓練欄位一致：
date, season, game_id, awayTeam, homeTeam, awayPts, homePts,
predictedHomeWinProb, actualHomeWin, projectedSpread,
netDiff, homeB2B, awayB2B, momentumDiff, efgDiff

只收「已結算且有特徵值」的比賽：待結算的還沒結果、沒特徵值的
（舊紀錄、回測種子）都不能進重訓，一律跳過並印出跳過原因統計。
同一場比賽（id）重複出現時只留第一筆；輸出按日期升序排列。

只用 Python 標準函式庫。

用法：
  python backend/history_json_to_csv.py predictions_history.json -o new_games.csv
  python backend/history_json_to_csv.py predictions_history.json  # 印到螢幕
"""
from __future__ import annotations

import argparse
import csv
import json
import sys

# 與 backend/historical_features_*.csv 的訓練欄位對齊。
CSV_COLUMNS = [
    "date", "season", "game_id", "awayTeam", "homeTeam",
    "awayPts", "homePts", "predictedHomeWinProb", "actualHomeWin",
    "projectedSpread", "netDiff", "homeB2B", "awayB2B",
    "momentumDiff", "efgDiff",
]

FEATURE_COLUMNS = ["netDiff", "homeB2B", "awayB2B", "momentumDiff", "efgDiff"]


def season_of_date(date: str) -> str:
    """NBA 賽季：10–12 月開季是 YYYY-(YY+1)，1–6 月是 (YY-1)-YY。"""
    try:
        year, month, _ = (int(p) for p in str(date).split("-"))
    except (ValueError, AttributeError):
        return ""
    if month >= 10:
        return f"{year}-{str((year + 1) % 100).zfill(2)}"
    return f"{year - 1}-{str(year % 100).zfill(2)}"


def game_id_of(record: dict) -> str:
    """從紀錄 id（`<gameId>@<date>` 或 `manual:<date>:<away>-at-<home>`）取 game_id。"""
    record_id = str(record.get("id", ""))
    if "@" in record_id:
        return record_id.split("@", 1)[0]
    if record_id.startswith("manual:"):
        return record_id
    return record_id


def convert(records: list[dict]) -> tuple[list[dict], dict]:
    """轉換並回傳 (rows, 統計)。"""
    rows: list[dict] = []
    seen: set[str] = set()
    stats = {"input": len(records), "kept": 0, "skipped_pending": 0,
             "skipped_no_features": 0, "skipped_duplicate": 0}
    for rec in records:
        if not isinstance(rec, dict):
            continue
        if rec.get("status") != "settled" or rec.get("actualHomeWin") is None:
            stats["skipped_pending"] += 1
            continue
        features = rec.get("features")
        if not isinstance(features, dict) or any(
            features.get(c) is None for c in FEATURE_COLUMNS
        ):
            stats["skipped_no_features"] += 1
            continue
        record_id = str(rec.get("id", ""))
        if record_id in seen:
            stats["skipped_duplicate"] += 1
            continue
        seen.add(record_id)
        date = str(rec.get("date", ""))
        rows.append({
            "date": date,
            "season": rec.get("season") or season_of_date(date),
            "game_id": game_id_of(rec),
            "awayTeam": rec.get("awayTeamId", ""),
            "homeTeam": rec.get("homeTeamId", ""),
            "awayPts": rec.get("actualAwayPts", ""),
            "homePts": rec.get("actualHomePts", ""),
            "predictedHomeWinProb": rec.get("predictedHomeWinProb", ""),
            "actualHomeWin": 1 if rec.get("actualHomeWin") else 0,
            "projectedSpread": rec.get("projectedSpread", ""),
            "netDiff": features["netDiff"],
            "homeB2B": 1 if features["homeB2B"] else 0,
            "awayB2B": 1 if features["awayB2B"] else 0,
            "momentumDiff": features["momentumDiff"],
            "efgDiff": features["efgDiff"],
        })
        stats["kept"] += 1
    rows.sort(key=lambda r: (str(r["date"]), str(r["game_id"])))
    return rows, stats


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="預測紀錄 JSON → 訓練用 CSV（標準函式庫 only）")
    parser.add_argument("input", help="App 匯出的預測紀錄 JSON")
    parser.add_argument("-o", "--output", default=None,
                        help="輸出的 CSV 路徑；不給時印到螢幕")
    args = parser.parse_args(argv)

    with open(args.input, encoding="utf-8") as f:
        data = json.load(f)
    records = data if isinstance(data, list) else data.get("records", [])
    rows, stats = convert(records)

    if args.output:
        with open(args.output, "w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=CSV_COLUMNS)
            writer.writeheader()
            writer.writerows(rows)
        print(f"寫入 {args.output}：{stats['kept']} 場")
    else:
        writer = csv.DictWriter(sys.stdout, fieldnames=CSV_COLUMNS)
        writer.writeheader()
        writer.writerows(rows)

    print(f"輸入 {stats['input']} 筆，保留 {stats['kept']} 場；"
          f"跳過：待結算 {stats['skipped_pending']} 筆、"
          f"無特徵值 {stats['skipped_no_features']} 筆、"
          f"重複 {stats['skipped_duplicate']} 筆。", file=sys.stderr)
    if rows:
        print(f"日期範圍：{rows[0]['date']} ～ {rows[-1]['date']}。", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
