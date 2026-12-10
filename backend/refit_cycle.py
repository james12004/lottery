#!/usr/bin/env python3
"""階段 4：手動重訓循環（編排腳本，沒有排程邏輯）。

流程：累積場數檢查與建議 → 轉換 → 切分 → 重訓 → 驗證對照 → 採用判斷 → 報告。

  1. 讀 App 匯出的預測紀錄 JSON，轉成新比賽 CSV。
     先算「自上次重訓以來累積了幾場新比賽」，未達約 100 場時印提醒並停止
     （除非加 --force）。建議累積約 100 場做一次；拖久一點也沒關係，
     只是跟上狀態的速度慢一點。
  2. 訓練集 = 全部歷史（backend/historical_features_all.csv，2796 場）
     ＋ 全部新比賽（扣掉驗證窗）。驗證窗 = 最近 100 場結算比賽（時間切分）。
  3. 三種變體各跑一次 train.py --refit-weights（寫到暫存權重檔，不動正式檔案）：
       (a) 全部數據
       (b) 只用最近兩季（2025-26＋2026-27）
       (c) 時間衰減加權（指數衰減，半衰期約一季，預設 90 天）
     只有 (b) 或 (c) 在驗證窗上 Brier 和 logLoss 都明顯贏過 (a)
     （Brier 好至少 0.005）才考慮換；否則用 (a)。
  4. 採用判斷：候選權重必須在驗證窗上 Brier 和 logLoss 都贏過
     「目前的線上權重」（基礎＋delta，腳本先用 online_update.py 重播合併
     寫成暫存權重檔），才採用。驗證用 train.py 的前端公式簡化版
     （frontend_prob_simple，5 項特徵，不做 Platt 校準——校準會把兩邊的
     差距抹平）；不用 evaluate_weights.py 的完整公式，是因為匯出的預測
     紀錄沒有 tov／orb／ftr 與高原資訊，算不出完整公式，兩者差異只在
     那些未參與學習的項。
  5. 採用時：把候選權重寫進 backend/model_weights.json
     （train.py 已自動寫 trainingMode 與 baseVersion），
     同步複製到 src/data/model_weights.json，
     並在 backend/CONTINUOUS_LEARNING_REPORT.md 追加一筆紀錄。
     不採用時：正式權重檔不動，只寫報告。
     無論採用與否，線上 delta 都不動——採用後 delta 會由前端在讀到
     新 baseVersion 時自動歸零（見 onlineUpdate.ts）。

--extra-csv：補充特徵檔（用 backend/build_historical_features.py 從 Kaggle
補回漏掉的比賽，例如電腦關機期間沒開 App、沒留下預測紀錄的比賽）。
限制：Kaggle 約一天延遲、夜間更新偶爾不穩；補資料時記錄快照日期。

--dry-run：跑完整流程、印出建議與驗證對照，但不寫權重檔、不寫報告。

只用 Python 標準函式庫。執行前請先在 App「預測紀錄」頁匯出 JSON 並備份。

用法：
  python backend/refit_cycle.py --history-json predictions_history.json
  python backend/refit_cycle.py --history-json predictions_history.json --force
  python backend/refit_cycle.py --history-json predictions_history.json --extra-csv kaggle_backfill.csv
  python backend/refit_cycle.py --history-json predictions_history.json --dry-run
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import os
import subprocess
import sys
import tempfile
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from history_json_to_csv import convert as json_to_rows  # noqa: E402
from online_update import apply_delta, empty_state, replay  # noqa: E402
from train import frontend_prob_simple  # noqa: E402

BASE_WEIGHTS_PATH = "backend/model_weights.json"
FRONTEND_WEIGHTS_PATH = "src/data/model_weights.json"
HISTORICAL_ALL_CSV = "backend/historical_features_all.csv"
REPORT_PATH = "backend/CONTINUOUS_LEARNING_REPORT.md"
VALIDATION_WINDOW = 100
SUGGESTED_NEW_GAMES = 100
SENSITIVITY_BRIER_MARGIN = 0.005
TIME_DECAY_HALF_LIFE_DAYS = 90
RECENT_SEASONS = ("2025-26", "2026-27")


def load_feature_csv(path: str) -> list[dict]:
    """讀歷史特徵 CSV（與 history_json_to_csv.py 產出的格式一致）。"""
    with open(path, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    out = []
    for r in rows:
        try:
            out.append({
                "date": str(r["date"]),
                "season": str(r.get("season", "")),
                "game_id": str(r.get("game_id", "")),
                "awayTeam": str(r.get("awayTeam", "")),
                "homeTeam": str(r.get("homeTeam", "")),
                "awayPts": r.get("awayPts", ""),
                "homePts": r.get("homePts", ""),
                "predictedHomeWinProb": float(r["predictedHomeWinProb"]),
                "actualHomeWin": r["actualHomeWin"] in ("1", "True", "true"),
                "projectedSpread": float(r.get("projectedSpread") or 0),
                "netDiff": float(r["netDiff"]),
                "homeB2B": float(r["homeB2B"]),
                "awayB2B": float(r["awayB2B"]),
                "momentumDiff": float(r["momentumDiff"]),
                "efgDiff": float(r["efgDiff"]),
            })
        except (KeyError, TypeError, ValueError):
            continue
    return out


def write_feature_csv(path: str, rows: list[dict]) -> None:
    columns = ["date", "season", "game_id", "awayTeam", "homeTeam",
               "awayPts", "homePts", "predictedHomeWinProb", "actualHomeWin",
               "projectedSpread", "netDiff", "homeB2B", "awayB2B",
               "momentumDiff", "efgDiff"]
    with open(path, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=columns)
        writer.writeheader()
        for r in rows:
            writer.writerow({c: (1 if r[c] is True else 0 if r[c] is False else r[c])
                             for c in columns})


def _clamp_prob(p: float) -> float:
    return min(0.999, max(0.001, p))


def metrics_on_window(games: list[dict], weights: dict) -> dict:
    """用前端公式（簡化版，不做校準）在驗證窗上算指標。"""
    n = len(games)
    correct = 0
    brier = 0.0
    logloss = 0.0
    for g in games:
        row = {"netDiff": g["netDiff"], "homeB2B": g["homeB2B"],
               "awayB2B": g["awayB2B"], "momentumDiff": g["momentumDiff"],
               "efgDiff": g["efgDiff"]}
        p = _clamp_prob(frontend_prob_simple(row, weights))
        y = 1 if g["actualHomeWin"] else 0
        if (p >= 0.5) == bool(y):
            correct += 1
        brier += (p - y) ** 2
        logloss += -(y * math.log(p) + (1 - y) * math.log(1 - p))
    return {"n": n, "accuracy": round(correct / n, 4),
            "brierScore": round(brier / n, 4), "logLoss": round(logloss / n, 4)}


def run_train_refit(input_csv: str, output_weights: str, variant: str,
                    time_decay_half_life: float | None, fit_iters: int) -> dict:
    """呼叫 train.py --refit-weights --fit-on-all 產出候選權重檔，回傳權重 dict。"""
    cmd = [sys.executable, "backend/train.py", "--refit-weights", "--fit-on-all",
           "--input", input_csv, "--output", output_weights,
           "--refit-variant", variant, "--fit-iters", str(fit_iters)]
    if time_decay_half_life:
        cmd += ["--time-decay-half-life-days", str(time_decay_half_life)]
    result = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8")
    print(result.stdout, end="")
    if result.returncode != 0:
        print(result.stderr, file=sys.stderr)
        raise SystemExit(f"train.py 失敗（變體 {variant}），請看上面的錯誤訊息。")
    with open(output_weights, encoding="utf-8") as f:
        return json.load(f)["weights"]


def append_report(entry: str) -> None:
    with open(REPORT_PATH, "a", encoding="utf-8") as f:
        f.write(entry)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="手動重訓循環（無排程，標準函式庫 only）")
    parser.add_argument("--history-json", required=True,
                        help="App「預測紀錄」頁匯出的 JSON（請先備份）")
    parser.add_argument("--extra-csv", default=None,
                        help="補充特徵檔（Kaggle 補回漏掉的比賽），格式同 historical_features_all.csv")
    parser.add_argument("--force", action="store_true",
                        help="新比賽未達約 100 場也強制執行")
    parser.add_argument("--dry-run", action="store_true",
                        help="跑完整流程但不寫權重檔、不寫報告")
    parser.add_argument("--fit-iters", type=int, default=3000,
                        help="probit 迴歸次數，預設 3000；流程檢查可用小數字")
    parser.add_argument("--time-decay-half-life-days", type=float,
                        default=TIME_DECAY_HALF_LIFE_DAYS,
                        help=f"時間衰減變體的半衰期（天），預設 {TIME_DECAY_HALF_LIFE_DAYS}")
    args = parser.parse_args(argv)

    # ---- 讀基礎權重與新比賽 ----
    with open(BASE_WEIGHTS_PATH, encoding="utf-8") as f:
        base_data = json.load(f)
    base_weights = base_data["weights"]
    base_version = base_data.get("baseVersion", "legacy-2026-12-06")
    base_trained_date = str(base_data.get("trainedAt", ""))[:10]
    print(f"目前基礎權重：{base_version}（訓練於 {base_trained_date}）")

    with open(args.history_json, encoding="utf-8") as f:
        exported = json.load(f)
    records = exported if isinstance(exported, list) else exported.get("records", [])
    new_rows, stats = json_to_rows(records)
    print(f"匯出檔 {stats['input']} 筆 → 可用新比賽 {stats['kept']} 場"
          f"（跳過：待結算 {stats['skipped_pending']} 筆、"
          f"無特徵值 {stats['skipped_no_features']} 筆、"
          f"重複 {stats['skipped_duplicate']} 筆）。")

    # ---- 步驟 1：累積場數檢查 ----
    new_since_base = [r for r in new_rows
                      if not base_trained_date or str(r["date"]) > base_trained_date]
    print(f"自上次重訓（{base_trained_date or '未知'}）以來累積新比賽：{len(new_since_base)} 場"
          f"（建議約 {SUGGESTED_NEW_GAMES} 場做一次）。")
    if len(new_since_base) < SUGGESTED_NEW_GAMES and not args.force:
        print(f"未達 {SUGGESTED_NEW_GAMES} 場，建議再累積一陣子再重訓；"
              "真的要現在做請加 --force。")
        print("（拖久一點也沒關係，只是跟上狀態的速度慢一點；線上學習仍在持續微調。）")
        return 0

    # ---- 步驟 2：合併全部數據，切出驗證窗 ----
    all_rows = load_feature_csv(HISTORICAL_ALL_CSV)
    seen_ids = {(r["date"], r["game_id"]) for r in all_rows}
    for r in new_rows:
        if (r["date"], r["game_id"]) not in seen_ids:
            all_rows.append(r)
            seen_ids.add((r["date"], r["game_id"]))
    extra_note = ""
    if args.extra_csv:
        extra_rows = load_feature_csv(args.extra_csv)
        added = 0
        for r in extra_rows:
            if (r["date"], r["game_id"]) not in seen_ids:
                all_rows.append(r)
                seen_ids.add((r["date"], r["game_id"]))
                added += 1
        extra_note = (f"補充檔 {args.extra_csv}：{len(extra_rows)} 場，"
                      f"新增 {added} 場（其餘與現有資料重複）。")
        print(extra_note)
    all_rows.sort(key=lambda r: (str(r["date"]), str(r["game_id"])))
    if len(all_rows) < VALIDATION_WINDOW + 50:
        print(f"全部數據只有 {len(all_rows)} 場，驗證窗要 {VALIDATION_WINDOW} 場、"
              "訓練至少 50 場，場數不夠，請先累積更多比賽。")
        return 2
    validation = all_rows[-VALIDATION_WINDOW:]
    training = all_rows[:-VALIDATION_WINDOW]
    print(f"全部數據 {len(all_rows)} 場（{all_rows[0]['date']} ～ {all_rows[-1]['date']}）："
          f"訓練 {len(training)} 場，驗證窗 {len(validation)} 場"
          f"（{validation[0]['date']} ～ {validation[-1]['date']}）。")

    # ---- 步驟 3：目前的線上權重（基礎＋delta，重播還原） ----
    online_state = replay(records, base_weights, base_version=base_version)
    online_weights = apply_delta(base_weights, online_state["delta"])
    print(f"目前線上權重：基礎 {base_version} ＋ delta（已學 {online_state['updatedGames']} 場）")
    print(f"  線上權重：{json.dumps(online_weights, ensure_ascii=False)}")
    online_m = metrics_on_window(validation, online_weights)
    print(f"  驗證窗：線上權重 準確率 {online_m['accuracy']}，"
          f"Brier {online_m['brierScore']}，logLoss {online_m['logLoss']}")

    # ---- 步驟 4：三種變體重訓 ----
    tmpdir = tempfile.mkdtemp(prefix="refit-cycle-")
    variants: dict[str, dict] = {}
    try:
        train_path = os.path.join(tmpdir, "training.csv")
        write_feature_csv(train_path, training)
        # (a) 全部數據
        out_a = os.path.join(tmpdir, "candidate-all-data.json")
        variants["all-data"] = {
            "weights": run_train_refit(train_path, out_a, "all-data", None,
                                       args.fit_iters),
            "trainGames": len(training),
            "file": out_a,
        }
        # (b) 最近兩季
        recent_rows = [r for r in training if r["season"] in RECENT_SEASONS]
        recent_path = os.path.join(tmpdir, "training-recent.csv")
        write_feature_csv(recent_path, recent_rows)
        out_b = os.path.join(tmpdir, "candidate-recent.json")
        variants["recent-two-seasons"] = {
            "weights": run_train_refit(recent_path, out_b, "recent-two-seasons", None,
                                       args.fit_iters),
            "trainGames": len(recent_rows),
            "file": out_b,
        }
        # (c) 時間衰減加權
        out_c = os.path.join(tmpdir, "candidate-decay.json")
        variants["time-decay"] = {
            "weights": run_train_refit(
                train_path, out_c, "time-decay", args.time_decay_half_life_days,
                args.fit_iters),
            "trainGames": len(training),
            "file": out_c,
        }
    except SystemExit:
        raise
    except Exception as e:  # noqa: BLE001
        print(f"重訓過程出錯：{e}", file=sys.stderr)
        return 1

    print("\n變體驗證對照（驗證窗，最近 100 場，前端公式，不做校準）：")
    variant_metrics: dict[str, dict] = {}
    for name, v in variants.items():
        m = metrics_on_window(validation, v["weights"])
        variant_metrics[name] = m
        print(f"  {name}（{v['trainGames']} 場訓練）：準確率 {m['accuracy']}，"
              f"Brier {m['brierScore']}，logLoss {m['logLoss']}")
    # 敏感度判斷：(b) 或 (c) 必須 Brier 和 logLoss 都明顯贏過 (a) 才換。
    chosen = "all-data"
    for challenger in ("recent-two-seasons", "time-decay"):
        cm = variant_metrics[challenger]
        am = variant_metrics["all-data"]
        if (cm["brierScore"] < am["brierScore"] - SENSITIVITY_BRIER_MARGIN
                and cm["logLoss"] < am["logLoss"]):
            chosen = challenger
            print(f"  → {challenger} 明顯贏過全部數據（Brier 好至少 {SENSITIVITY_BRIER_MARGIN}），改用 {challenger}。")
            break
    if chosen == "all-data":
        print("  → 沒有變體明顯贏過全部數據，維持全部數據 (a)。")

    # ---- 步驟 5：採用判斷（候選 vs 線上權重，兩項都要贏） ----
    candidate = variants[chosen]["weights"]
    candidate_m = variant_metrics[chosen]
    adopt = (candidate_m["brierScore"] < online_m["brierScore"]
             and candidate_m["logLoss"] < online_m["logLoss"])
    print(f"\n採用判斷（候選 {chosen} vs 目前線上權重）：")
    print(f"  候選：Brier {candidate_m['brierScore']}，logLoss {candidate_m['logLoss']}")
    print(f"  線上：Brier {online_m['brierScore']}，logLoss {online_m['logLoss']}")
    print("  結果：" + ("採用" if adopt else "不採用（正式權重檔不動，只寫報告）"))

    # ---- 步驟 6：寫檔與報告 ----
    run_date = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    entry = (
        f"\n## 重訓 {run_date}（{'採用' if adopt else '不採用'}）\n\n"
        f"- 基礎版本：{base_version}（訓練於 {base_trained_date}）\n"
        f"- 自上次重訓累積新比賽：{len(new_since_base)} 場；"
        f"全部數據 {len(all_rows)} 場（訓練 {len(training)} 場，驗證窗 {len(validation)} 場）\n"
        f"- 匯出檔統計：輸入 {stats['input']} 筆，保留 {stats['kept']} 場，"
        f"跳過待結算 {stats['skipped_pending']} 筆、無特徵值 {stats['skipped_no_features']} 筆、"
        f"重複 {stats['skipped_duplicate']} 筆\n"
        + (f"- {extra_note}\n" if extra_note else "")
        + f"- 線上權重（基礎＋delta，已學 {online_state['updatedGames']} 場）："
        f"準確率 {online_m['accuracy']}，Brier {online_m['brierScore']}，logLoss {online_m['logLoss']}\n"
    )
    for name, v in variants.items():
        m = variant_metrics[name]
        suffix = ""
        if name == chosen:
            if adopt:
                suffix = " ← 採用"
            elif chosen != "all-data":
                suffix = " ← 敏感度勝出，但未通過採用門檻"
            else:
                suffix = " ← 候選，未通過採用門檻"
        entry += (f"- 變體 {name}（{v['trainGames']} 場訓練）："
                  f"準確率 {m['accuracy']}，Brier {m['brierScore']}，logLoss {m['logLoss']}"
                  + suffix + "\n")
    entry += (f"- 採用變體：{chosen}；採用判斷：{'通過' if adopt else '未通過'}\n"
              f"- 候選權重：{json.dumps(candidate, ensure_ascii=False)}\n")
    if args.dry_run:
        print("\n--dry-run：不寫權重檔、不寫報告。以下是會寫進報告的內容：")
        print(entry)
        return 0

    if adopt:
        # 候選權重檔是 train.py 寫的暫存檔，裡面已有 trainingMode 與 baseVersion。
        # 讀回來、補上本次重訓的中繼資料，再寫進正式權重檔。
        candidate_file = variants[chosen]["file"]
        with open(candidate_file, encoding="utf-8") as f:
            candidate_data = json.load(f)
        candidate_data["trainingDataGames"] = len(all_rows)
        candidate_data["validationWindowGames"] = len(validation)
        candidate_data["validationWindow"] = {
            "online": online_m, "candidate": candidate_m,
            "adoptedVariant": chosen,
        }
        with open(BASE_WEIGHTS_PATH, "w", encoding="utf-8") as f:
            json.dump(candidate_data, f, ensure_ascii=False, indent=2)
            f.write("\n")
        with open(FRONTEND_WEIGHTS_PATH, "w", encoding="utf-8") as f:
            json.dump(candidate_data, f, ensure_ascii=False, indent=2)
            f.write("\n")
        print(f"\n已採用：寫入 {BASE_WEIGHTS_PATH} 與 {FRONTEND_WEIGHTS_PATH}")
        print(f"新 baseVersion：{candidate_data.get('baseVersion')}，"
              "前端下次開啟時會把線上 delta 歸零（基礎權重已換版）。")
        print("下一步：跑 npm.cmd run build 與 npm.cmd run test，確認無誤後開 PR 合併。")
        entry += (f"- 新 baseVersion：{candidate_data.get('baseVersion')}\n")
    else:
        print("\n不採用：正式權重檔不動。線上學習繼續微調，下次累積夠了再重訓。")

    append_report(entry)
    print(f"報告已追加到 {REPORT_PATH}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
