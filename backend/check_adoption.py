#!/usr/bin/env python3
"""採用判斷小幫手：候選權重在測試集上是否贏過舊權重。

用法（在 repo 根目錄執行）：
    python backend/check_adoption.py \
        --test backend/historical_features_test.csv \
        --old-weights backend/model_weights.json \
        --new-weights %TEMP%\\starting_candidate.json

判斷規則（與 backend/evaluate_weights.py 的「採用門檻」同一套）：
  新權重（含 Platt 校準）的 Brier 與 logLoss 兩項都優於舊權重，才採用。
  通過時 exit code 0，未通過時 exit code 1（給 train.bat 判斷用）。
只用 Python 標準函式庫；計算直接重用 evaluate_weights.py 的函式。
"""
from __future__ import annotations

import argparse
import csv
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from evaluate_weights import frontend_prob, load_weights, metrics  # noqa: E402


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="判斷候選權重是否應採用（Brier 與 logLoss 都贏才採用）")
    parser.add_argument("--test", required=True, help="測試集特徵 CSV")
    parser.add_argument("--old-weights", required=True, help="舊權重檔（model_weights.json）")
    parser.add_argument("--new-weights", required=True, help="新權重檔（train.py 產出）")
    args = parser.parse_args(argv)

    with open(args.test, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    old_w, _ = load_weights(args.old_weights)
    new_w, new_cal = load_weights(args.new_weights)

    old_m = metrics(rows, [frontend_prob(r, old_w, None) for r in rows])
    new_m = metrics(rows, [frontend_prob(r, new_w, new_cal) for r in rows])
    adopt = new_m["brierScore"] < old_m["brierScore"] and new_m["logLoss"] < old_m["logLoss"]

    print(f"測試集：{len(rows)} 場（{args.test}）")
    print(f"舊權重：Brier {old_m['brierScore']:.4f}，logLoss {old_m['logLoss']:.4f}，準確率 {old_m['accuracy']:.4f}")
    print(f"新權重：Brier {new_m['brierScore']:.4f}，logLoss {new_m['logLoss']:.4f}，準確率 {new_m['accuracy']:.4f}")
    print("採用門檻（Brier 與 logLoss 兩項都優於舊權重）："
          + ("通過，建議採用" if adopt else "未通過，建議不採用"))
    return 0 if adopt else 1


if __name__ == "__main__":
    sys.exit(main())
