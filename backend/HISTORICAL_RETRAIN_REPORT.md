# 歷史資料重訓：驗證報告

> 日期：2026-12-10｜快照：Kaggle 數據集 2026-12-10 下載｜執行者：Muse
> 結論先行：**不採用新權重**。重訓沒有贏過現行權重，`backend/model_weights.json`
> 與 `src/data/model_weights.json` **完全沒動**。這個 PR 只交付數據集、
> 重建腳本、驗證工具與本報告。

## 1. 新舊權重在同一測試集上的對照（2026-27 到 2026-12-06，336 場）

| 模型 | 準確率 | Brier（越低越好） | logLoss（越低越好） | ECE |
|---|---:|---:|---:|---:|
| 舊權重（現行，前端公式） | 0.6399 | **0.2172** | **0.6237** | 0.0662 |
| 新權重（前端公式，無校準） | 0.6577 | 0.2362 | 0.6654 | 0.1221 |
| 新權重（前端公式＋Platt 校準） | 0.6518 | 0.2330 | 0.6588 | 0.1058 |
| 新權重（邏輯斯模型本身，診斷用） | 0.6458 | 0.2176 | 0.6247 | 0.0541 |

採用門檻是 Brier **與** logLoss 兩項都優於舊權重。新權重兩項都輸，
未通過。準確率新權重略高（0.6577 vs 0.6399），但 336 場的準確率
95% 信賴區間約 ±5 個百分點，這點差距不算贏；Brier 差 0.019 則是
實質退步。

同樣的結論在其餘切分也成立（舊權重完全沒輸過）：
- 訓練檔前 1968 場（in-sample）：邏輯斯新模型 0.6560／0.2132／0.6144，
  舊模型 0.6550／0.2144／0.6175——平手。
- 訓練檔後 492 場（train.py 內部驗證切分，2026-02-01～04-12）：
  邏輯斯新模型 0.7419／0.1880／0.5608，舊模型 0.7520／0.1909／0.5682——
  舊模型準確率更高，Brier／logLoss 平手。

## 2. 為什麼沒贏：兩個原因

### 2a. `train.py --refit-weights` 有尺度錯配的 bug（主因）

`train.py` 的重訓用邏輯斯迴歸擬合，產出的是 **log-odds 係數**；
但前端 `situationalModel.ts` 用的是 **probit 公式**（讓分除以標準差
11.5 再取常態 CDF）。兩種係數的尺度差約 6.76 倍（11.5／1.702），
直接把邏輯斯係數當成前端權重，會把所有讓分壓縮約 7 倍，
機率全部向 0.5 靠攏，Brier／logLoss 與校準（ECE 0.1221 vs 0.0662）
一起變差：

| 權重 | 舊（分數尺度） | 新（邏輯斯尺度） | 新 ×7.25（換算後） |
|---|---:|---:|---:|
| homeCourtAdvantage | 1.93 | 0.2676 | 1.94 |
| netRatingWeight | 0.575 | 0.1033 | 0.75 |
| homeB2BPenalty | -2.64 | -0.3772 | -2.73 |
| awayB2BPenalty | -0.6 | 0.1648 | 1.19 |
| momentumWeight | 1.53 | -0.1059 | -0.77 |
| efgWeight | 0.02 | 0.0136 | 0.10 |

換算後主場與 Net 評分係數與舊權重接近，證實只是尺度問題。
但即使把尺度修正（以訓練檔 logLoss 最佳的 7.25 倍換算），
測試集仍是 0.6399／0.2190／0.6283，Brier 與 logLoss 還是輸舊權重。
所以尺度 bug 解釋了「為什麼輸很多」，但不是「為什麼沒贏」。

### 2b. 舊權重本來就是用同一批資料訓出來的（所以沒有新資訊可挖）

原始權重的訓練集是 2701 場、三季例行賽；本次重建的數據集
（2024-25＋2025-26＋2026-27 到 12 月 6 日）幾乎就是同一批比賽。
用同一批資料重訓一次，不可能無中生有變得更好——最多打平。
實測也正是打平（邏輯斯模型本身：Brier 0.2176 vs 0.2172，
logLoss 0.6247 vs 0.6237）。

另外兩個雜訊來源：
- 特徵定義只能近似：原始訓練沒寫清楚動能是看幾場、Net 評分是
  累計還是近 10 場。本次動能用「近 10 場勝率差」（與 `train.py`
  文件與前端公式一致），但特徵間共線性很高
  （netDiff–efgDiff 相關係數 0.658、netDiff–momentumDiff 0.536），
  導致重訓的動能係數符號翻轉（-0.1059，舊權重為 +1.53）。
- 原始 2701 場的確切組成無法還原：本次到 12 月 6 日共 2796 場，
  比 2701 多約 95 場，原始數據集的截止方式不明（見 §3）。

### 2c. `train.py` 內部驗證數字會誤導

`train.py --refit-weights` 印的「驗證集準確率 0.7419／Brier 0.1882」
有兩個問題：第一，它是用邏輯斯模型算的，不是用前端公式；
第二，它沒有拿舊權重在同一切分上比較——同一批 492 場舊模型
其實是 0.7520／0.1909，完全沒輸。只看新模型的數字會以為
重訓大勝，實際上沒有。建議後續修正 `train.py`：
重訓應直接擬合 probit 迴歸（或把邏輯斯係數換算到分數尺度），
且驗證輸出應同時列出舊權重的對照指標。

## 3. 數據集：來源、範圍、核對

- 來源：Kaggle `eoinamoore/historical-nba-data-and-player-box-scores`，
  公開數據集，2026-12-10 不登入直接下載（`Games.csv`、`TeamStatistics.csv`）。
  原始逐場大檔不進 repo；本 PR 只放衍生特徵 CSV 與生成腳本。
- 範圍：例行賽。2024-25：1230 場；2025-26：1230 場；
  2026-27 到 2026-12-06：336 場。訓練檔 2460 場，測試檔 336 場，
  全部檔 2802 場（含 12 月 7–8 日的 6 場，超出測試截止日，僅供參考）。
- 排除：2024 NBA Cup 決賽（gameId 62400001）在 Kaggle 資料裡被誤標為
  Regular Season，該場不計入例行賽戰績，已明確排除（排除後 2024-25
  正好 1230 場）。2025 年決賽標示正確，已被 gameType 過濾。
  另排除 TeamStatistics 裡 teamId=0 的空白佔位列（2 場各 1 列）。
- 缺漏：目標區間內 0 場缺 box score（規劃時擔心的 2024-25 缺 7 場
  在本次下載的快照中不存在）。
- 待確認：原始 2701 場比本次 2796 場少約 95 場，原始數據集的
  確切截止方式不明；不影響本次結論（重訓本來就沒贏）。

特徵口徑（皆只用比賽日期之前的資料，同一天稍早的比賽也不算）：
- netDiff：主隊賽前 Net Rating 減客隊，再乘節奏係數（平均 pace／100）。
  Net Rating 由累計攻防效率算出（回合數用 Dean Oliver 估算式，
  取主客兩隊估算值平均）；累計範圍為本季開季至今，開季先驗為
  上季季末數據，權重相當於 10 場比賽。
- momentumDiff：主隊近 10 場勝率減客隊（可跨季）；場次不足時
  以 (勝場＋2.5)／(場次＋5) 向 0.5 收縮。
- efgDiff：主隊賽前累計 eFG% 減客隊（百分點），同樣本季累計＋上季先驗。
- homeB2B／awayB2B：前一天有無出賽（任何正式比賽，含 NBA Cup 分組賽）。
- predictedHomeWinProb：舊權重、前端公式算出的賽前主隊勝率
  （含主場優勢、高原加成、四因子微調）。

合理性抽查（皆通過）：
- 2024-25 季末 Net Rating：雷霆約 +11.7、騎士約 +8.8，與公開數據相符。
- 主場勝率 54.5%、B2B 比率約 17–18%、pace 約 97–106
  （灰熊最快，符合 2024-25 實際情況）。
- 舊模型機率以特徵 CSV 重算，與腳本內部計算的最大誤差 0.0001。
- 舊模型在訓練檔的指標（0.6744／0.2097／0.6076）與原始權重
  宣稱的測試集指標（0.6876／0.2005／0.5857）量級一致。

## 4. nba_api 交叉驗證：未能在雲端執行，改留腳本

在雲端 VM 上呼叫 NBA 官方 Stats API 逾時（stats.nba.com 擋雲端 IP，
與規劃書預期一致）。已新增 `backend/crosscheck_nba_api.py`，
請在自己的電腦上跑（`pip install nba_api pandas` 後
`python backend/crosscheck_nba_api.py`），它會核對三季場數
（1230／1230／336）是否與官方一致。

## 5. 本次 PR 的內容

- `backend/build_historical_features.py`：特徵重建腳本（需 pandas）。
- `backend/historical_features_train.csv`：2460 場訓練特徵。
- `backend/historical_features_test.csv`：336 場測試特徵。
- `backend/historical_features_all.csv`：2802 場全部特徵。
- `backend/evaluate_weights.py`：新舊權重對照工具（前端公式）。
- `backend/crosscheck_nba_api.py`：nba_api 交叉驗證腳本（本地跑）。
- `backend/HISTORICAL_RETRAIN_REPORT.md`：本報告。
- **沒有動**：`backend/model_weights.json`、`src/data/model_weights.json`、
  `src/`、`README.md`、`package.json`、`train.py`。

重現方式（在 repo 根目錄）：
```bash
# 1. 下載 Kaggle 數據集（公開下載，不需登入）
#    https://www.kaggle.com/datasets/eoinamoore/historical-nba-data-and-player-box-scores
#    取 Games.csv、TeamStatistics.csv
# 2. 重建特徵
python backend/build_historical_features.py --games Games.csv --team-stats TeamStatistics.csv --out-dir backend
# 3. 重訓（先 dry-run）
python backend/train.py --input backend/historical_features_train.csv --refit-weights --dry-run
# 4. 對照驗證（需先跑出新權重檔，見 train.py 輸出）
python backend/evaluate_weights.py --test backend/historical_features_test.csv \
    --old-weights backend/model_weights.json --new-weights /tmp/refit_weights.json
```

## 6. 後續建議

1. 修正 `train.py --refit-weights`：改擬合 probit 迴歸（或換算尺度），
   且驗證輸出同時列出舊權重對照。否則下次重訓仍會產出錯尺度的權重。
2. 真正能讓模型變好的新資料，不是重訓同一批舊比賽，而是
   (a) 2026-27 賽季剩餘比賽打完後納入，(b) App 自己累積的預測紀錄
   （已在 PR #2 實作），兩者都是模型沒見過的新資訊。
3. 下次重訓前，先在自己的電腦跑 `backend/crosscheck_nba_api.py`
   完成官方交叉驗證。
