# NBA 勝率情勢分析引擎

> 這個專案雖然放在名為 `lottery` 的 repo 裡，但它不是樂透程式，而是一個 **NBA 勝率分析工具**：輸入兩支球隊，算出賽前勝率與預測讓分，再對照台灣運彩玩法（不讓分、讓分、大小、勝分差、單雙、過關）。

## 功能

- **賽前情勢預測**：選客隊與主隊，自動帶入 ESPN 的賽程體能（背靠背 B2B）、傷兵名單，再結合攻防效率、四因子對位與近 10 場動能，算出雙方勝率、預測讓分與預測總分。
- **近期賽程列**：頁面上方會自動載入近期賽事，點一場比賽只會選取它，不會自動跳頁；再按提示裡的按鈕看賽前預測。
- **台灣運彩對照與過關**：把模型機率對照運彩玩法（不讓分、讓分、大小、勝分差、單雙、主／客隊大小、複合玩法），手動輸入盤口／賠率後顯示 edge 與期望值；還可以跨場串關算過關組合。
- **預測紀錄**：「預測紀錄」頁籤會自動存下每一場賽前預測，比賽打完自動對帳，顯示準確率、Brier 分數、logLoss 與校準情形，還可以匯出 JSON / CSV 拿去訓練。
- **訓練好的模型權重**：賽前勝率用的是 `backend/model_weights.json` 的訓練權重（2026-12-06，2701 場，準確率 68.76%），不是寫死數字；頁面上會顯示模型版本。

## 資料來源

- 即時比分、賽程與傷兵名單來自 ESPN 公開 API（開發與預覽伺服器會透過 `vite.config.ts` 的 proxy 轉發到 `site.api.espn.com`）。
- 若連不上 ESPN，App 會顯示提示並改用內建的 30 隊數據繼續運作。
- 球隊基礎數據（攻防效率、四因子、近況）放在 `src/data/teams.ts`。

## 如何開啟

### 前置需求

- Node.js 18 以上（建議使用 LTS 版本）
- npm（隨 Node.js 一起安裝）

### 步驟

```bat
:: 1. 取得程式碼
git clone https://github.com/james12004/lottery.git
cd lottery

:: 2. 安裝依賴套件（第一次執行需要，之後不用重跑）
npm.cmd install

:: 3. 啟動開發伺服器
npm.cmd run dev
```

也可以點兩下 `start.bat`（做的事跟 `npm.cmd run dev` 一樣）。

啟動後在瀏覽器打開終端機顯示的網址，通常是：

```text
http://localhost:5173
```

改程式碼後頁面會自動重新整理，不用重開伺服器。

如果 `npm.cmd` 找不到，請確認 Node.js 已安裝，且安裝時有勾選「Add to PATH」；裝好後要重開終端機再試。

## 其他常用指令

```bat
:: 檢查 TypeScript 並打包正式版，產出到 dist\
npm.cmd run build
:: 在本機預覽打包好的正式版
npm.cmd run preview
:: 執行測試（vitest）
npm.cmd run test
```

## 使用方式（三步驟）

1. **選比賽**：在上方賽程列點一場比賽，或直接在「客隊 / 主隊」選單搜尋球隊（今日有比賽的球隊會排在最前面）。
2. **看賽前預測**：在「賽前情勢預測」頁籤看雙方勝率、預測讓分與總分，以及右邊的「情勢影響拆解」（「+」代表對主隊有利）。想自己假設狀況（例如某位球員缺陣、中立場地），可以打開「假設調整（What-if）」；上面會明確顯示現在是「自動偵測中（ESPN）」還是「手動微調中」，隨時可以按「恢復自動偵測」回到自動模式。
3. **看過往預測、拿去訓練**：切到「預測紀錄」頁籤，看準確率與校準情形；要訓練時按「匯出 JSON」，再照上面「模型與訓練」一節跑 `backend/train.py`。

> 「即時賽況勝率」分頁暫時拿掉了（2026-12-11，專心做賽前投注）。元件還在 `src/components/InGameSimulator.tsx`，連同測試都保留，要加回來只要恢復分頁與掛載。

## 預測紀錄：過往預測存在哪裡？

- 每次顯示賽前預測，系統就會自動記一筆：日期、對戰組合、預測勝率、讓分、總分、各因子拆解，以及當時的體能、傷兵與場地設定。賽程列上的比賽和手動選的對戰都會記，同一場不會重複記。
- 比賽打完、ESPN 回報終場比分後，該筆紀錄會自動結算為「猜對 / 猜錯」。
- 第一次開啟時，紀錄頁會先帶入 `backend/model_weights.json` 裡的 10 場回測（2026-12-02–05，標示為「回測」），所以一進來就有東西可以看。
- 紀錄存在這台瀏覽器的 localStorage，換電腦不會跟著走。請用「預測紀錄」頁的「匯出 JSON」備份或帶走；匯出的 JSON 可以直接餵給 `backend/train.py`。
- 指標只用「已結算」的比賽計算：準確率 = 猜對 / 已結算；Brier 分數與 logLoss 都是越低越好。

## 台灣運彩對照（限 18 歲以上，理性投注）

賽前預測頁下方有「運彩對照」與「過關計算器」，把模型機率對照台灣運彩的玩法：

- **玩法**：不讓分、讓分（多條線是各自獨立的玩法群組，可分別輸入）、大小、勝分差（12／6／3 選項）、單雙、主隊／客隊大小、複合玩法（不讓分／大小、讓分／大小）。
- **盤口與賠率要手動輸入**：台灣運彩沒有公開 API。每天對照官網當日賽事表，把讓分數、總分線、賠率填進表格，App 即時算模型機率、隱含機率、edge 與期望值。玩法有開但暫無賠率時是正常狀態，只顯示模型機率；輸入超過 24 小時的盤口會標示過期。
- **機率怎麼算**：勝分差、讓分用分差殘差標準差 14.51 分；大小用總分殘差標準差 19.13 分；主隊／客隊大小與複合玩法用二元得分模型（主客得分標準差 12.02／12.00 分、相關係數 +0.27）加蒙地卡羅 20,000 次抽樣。參數由三季 2796 場歷史驗證，完整校準表見 `backend/SPORTSLOTTERY_VALIDATION_REPORT.md`。主隊勝率本身仍用訓練權重的 probit 公式（標準差 11.5），不動。
- **單雙沒有優勢**：三季實際總分單數比例是 50.5%，單雙約 50%，不建議以此下注。
- **預測紀錄會一起對帳**：有輸入盤口的比賽，比賽打完後「預測紀錄」頁的「運彩對帳」欄會顯示每個選項中／沒中／走盤。
- **過關計算器**：選 2–12 場跨場串關（同一場只能選一注，官方禁止同場串關），組合機率與賠率相乘，期望值＝組合賠率 × 組合機率 − 1。串越多期望值越低。
- **誠實提醒**：回測只能驗證「機率準不準」，不能驗證「照著買賺不賺」（歷史台彩賠率沒有公開存檔）。台彩抽水高，多數選項期望值為負，edge 為正也不代表穩賺。本 App 只算機率，不經手金錢、不代下注。

## 模型與訓練

### 訓練資料

訓練資料已經在 repo 裡，不用下載就能訓練：

- `backend/historical_features_train.csv`：2460 場（2024-25＋2025-26）
- `backend/historical_features_test.csv`：336 場（2026-27 到 2026-12-06）
- `backend/historical_features_all.csv`：2802 場（全部三季）

要重建或更新資料，跑 `backend\build_historical_features.py`（需要 pandas；
從 Kaggle `eoinamoore/historical-nba-data-and-player-box-scores` 公開數據集下載，
不用登入；約慢一天）：

```bat
:: 先去 Kaggle 下載 Games.csv 與 TeamStatistics.csv，再重建特徵
:: （輸出到暫存目錄，確認沒問題再複製到 backend，不要直接蓋掉 repo 裡的歷史檔）
python backend\build_historical_features.py --games Games.csv --team-stats TeamStatistics.csv --out-dir %TEMP%\rebuild
```

### 權重檔案

- 權重來源是 `backend/model_weights.json`（訓練日期、2701 場、準確率 68.76%、Brier 0.2005、logLoss 0.5857，以及主場 1.93、Net 評分 0.575、B2B、動能、eFG 等係數）。
- 前端用的是它的副本 `src/data/model_weights.json`，由 `src/lib/probability/trainedWeights.ts` 讀取；`src/lib/probability/situationalModel.ts` 不再寫死主場優勢等數字。
- 重新訓練後，請同步副本再測試（用 `train.bat` 訓練的話，同步與檢查都自動做，不用手動打）：

```bat
copy backend\model_weights.json src\data\model_weights.json
npm.cmd run build
npm.cmd run test
```

### 校準：讓模型不要太自信或太保守

預設的訓練不是「重訓權重」，而是「校準」：用已結算的比賽學一個 Platt scaling 校準（`a + b * logit(p)`），修正模型太自信或太保守的問題。校準結果存在權重檔的 `calibration` 欄位，前端下次開啟自動套用，原始權重不會動。

前置需求：Python 3（不需額外套件，只用標準函式庫）。

在專案資料夾裡開 cmd，一行一行打：

```bat
:: 第 1 步：在 App「預測紀錄」頁按「匯出 JSON（給 train.py）」，存成 predictions-history.json
:: 第 2 步：只看結果，不寫檔
python backend\train.py --input predictions-history.json --dry-run

:: 第 3 步：結果合理，再真的更新權重檔（只新增 / 更新 calibration 欄位，原始權重不動）
python backend\train.py --input predictions-history.json --output backend\model_weights.json

:: 第 4 步：同步到前端並檢查
copy backend\model_weights.json src\data\model_weights.json
npm.cmd run build
npm.cmd run test
```

### 完整重訓權重（需要更多資料）

完整重訓權重（`--refit-weights`）需要 CSV 提供特徵欄位（`netDiff,homeB2B,awayB2B,momentumDiff,efgDiff`）且至少 50 場已結算比賽；資料不夠時腳本會明確拒絕並改做校準，不會假裝重訓成功：

```bat
python backend\train.py --input data.csv --refit-weights
```

完整重訓的詳細步驟在下面「持續學習」一節：第 2 步換起始權重、第 3 步手動重訓循環。

### 範例資料（只能測腳本，不能當正式訓練）

`backend/sample_training_data.csv` 就是權重檔裡那 10 場真實回測，可用來測試腳本能不能跑：

```bat
python backend\train.py --input backend\sample_training_data.csv --dry-run
```

10 場比賽遠遠不夠真正校準或重訓，跑出來的數字看看就好。請先讓 App 每天自動累積預測紀錄，至少 20 場以上再談校準，50 場以上再談重訓。

## 持續學習：模型會自己越打越準嗎？

這個 App 的模型不是「訓一次就定型」：它會一場一場學，也會定期整批重訓。
但要先講清楚——**它學得動，但進步很慢**。單場 NBA 的準確率天花板大約
68–70%，現在約 64–65%；持續學習一季大約只能把 Brier 改善 0.002–0.005。
如果跑完回測發現沒進步，那是正常結果，不是壞掉（見下面第 1 步）。

### 整體是三步

1. **先檢查「一場一場學」有沒有用**：跑一次完整回測，一個指令，約兩分鐘。
2. **再換起始權重**：用全部三季 2802 場比賽重新訓一組權重，取代 2026-12-06 那組舊的。
3. **之後 App 每天自動學**：大約每 100 場新比賽，再手動做一次完整重訓。

下面照順序做。需要判斷的地方，不用自己對門檻——把跑出來的結果貼給 Muse 看。

### 最快的做法：跑 train.bat

第一次訓練不用一步一步打指令，點兩下 `train.bat`（或在專案資料夾裡打
`train.bat`）就好，它會照順序跑完：回測 → 驗證 → 重訓 → 同步前端 →
建置測試，中間出錯就自己停下來告訴你。跑完再點兩下 `start.bat` 開網頁，
權重已經連上了（頁面上的模型版本會變成新的）。

下面第 0～3 步是同樣的流程拆開寫，`train.bat` 出問題時再一行一行手動跑。

### 第 0 步：先把最新程式抓下來

開始之前，先確認你電腦上的程式是最新的。在專案資料夾裡開 cmd，跑：

```bat
git pull
```

### 第 1 步：跑完整回測（確認線上學習有沒有用）

第一次使用前，先跑一次完整回測，確認線上學習在你的數據上有沒有增益。
在專案資料夾裡開 cmd，跑：

```bat
python backend\sequential_backtest.py --base-weights pr5 --json-out backend\backtest_full_336.json
```

跑 336 場（2026-10-20 ～ 2026-12-06），約 2 分鐘。跑完會印一張表：η × ρ 九組比較、固定權重對照組、關機補學模擬、第 100／200 場的重訓模擬，以及 go／no-go 結論。

重點看最後 100 場的 Brier：學習版比固定權重好至少 0.005 且 logLoss 不變差，才算有增益；否則結論是「無增益」，線上學習預設用最小 η（0.01）或關閉微調、只保留手動重訓。把跑出來的結果貼給 Muse，由 Muse 判斷要不要繼續。

跑完把數字填進 `backend/CONTINUOUS_LEARNING_BACKTEST_REPORT.md` 的「完整回測結果」表格（雲端只跑過 100 場切片，數字在同一份報告裡）。

### 第 2 步：換起始權重（只做一次）

把 2026-12-06 的舊權重，換成用全部三季歷史數據重訓的起始權重。
詳細程序與驗證表見 `backend/CONTINUOUS_LEARNING_STARTING_WEIGHTS.md`。

先驗證。在專案資料夾裡開 cmd，一行一行打：

```bat
:: 先驗證：用 2460 場訓、336 場測，確認沒有退步
python backend\train.py --refit-weights --fit-on-all --input backend\historical_features_train.csv --output %TEMP%\starting_candidate.json
python backend\evaluate_weights.py --test backend\historical_features_test.csv --old-weights backend\model_weights.json --new-weights %TEMP%\starting_candidate.json
```

驗證的數字貼給 Muse，看要不要採用。沒問題的話，再用全部三季數據訓出最終起始權重：

```bat
:: 用全部三季數據（2802 場）訓出最終起始權重，寫入正式權重檔
python backend\train.py --refit-weights --fit-on-all --input backend\historical_features_all.csv --output backend\model_weights.json
copy backend\model_weights.json src\data\model_weights.json
```

最後確認，兩個都通過就好：

```bat
npm.cmd run build
npm.cmd run test
```

- `train.py` 會自動寫入 `trainingMode: "continuous-learning-base-v1"` 與
  `baseVersion: "cl-base-<當天日期>"`；換版後瀏覽器的 delta 會自動歸零。
- 動量權重符號翻轉（重訓 −0.62 vs 舊 +1.53）是 netDiff 與 efgDiff 高度相關
  （0.658）造成的共線性現象，不是 bug；看整體指標，不要單看符號。
  完整說明見 `backend/CONTINUOUS_LEARNING_STARTING_WEIGHTS.md`。

### 第 3 步：手動重訓循環（約累積 100 場新比賽做一次，現在不用做）

**第 1 步：備份（每次重訓前都要做）**

在 App「預測紀錄」頁按「匯出 JSON」，存成 `predictions_history.json`
（建議檔名加上日期，例如 `predictions_history_2026-12-20.json`）。
每月至少備份一次，即使不重訓也要備份。

**第 2 步：先看 dry-run（第一次跑建議先這樣）**

在專案資料夾裡開 cmd，跑：

```bat
python backend\refit_cycle.py --history-json predictions_history.json --dry-run
```

`--dry-run` 會跑完整流程、印出建議與驗證對照，但不寫權重檔、不寫報告。
確認數字合理後，去掉 `--dry-run` 再跑一次。

**第 3 步：正式跑**

```bat
python backend\refit_cycle.py --history-json predictions_history.json
```

腳本會一步一步做，你只要看它印出的訊息：

1. 先算「自上次重訓以來累積了幾場新比賽」——未達約 100 場時會提醒你
   先等等並停止；真的要現在做請加 `--force`。
2. 把匯出的 JSON 轉成 CSV（待結算、無特徵值、重複的比賽會跳過並印出統計），
   與全部歷史數據合併；驗證窗取最近 100 場結算比賽，剩下的當訓練集。
3. 三種變體各跑一次重訓：(a) 全部數據、(b) 只用最近兩季、
   (c) 時間衰減加權（半衰期 90 天）。只有 (b) 或 (c) 在驗證窗上
   Brier 和 logLoss 都明顯贏過 (a)（Brier 好至少 0.005）才考慮換。
4. 採用判斷：候選權重必須在驗證窗上 Brier 和 logLoss 都贏過
   「目前的線上權重」（基礎＋delta，腳本會先用匯出檔重播還原），才採用。
5. 採用時：寫入 `backend/model_weights.json` 與 `src/data/model_weights.json`，
   並在 `backend/CONTINUOUS_LEARNING_REPORT.md` 追加一筆紀錄；
   不採用時：正式權重檔不動，只寫報告。

**第 4 步：採用後要做的事**

在專案資料夾裡開 cmd，跑：

```bat
npm.cmd run build
npm.cmd run test
```

兩個都通過後，把權重檔的變更開一個 PR，由你合併。
合併後，前端下次開啟讀到新 `baseVersion`，線上的 delta 會自動歸零重學。
不採用時什麼都不用做，線上學習繼續微調，下次累積夠了再重訓。

**補回漏掉的比賽（--extra-csv）**

電腦關機期間沒留下預測紀錄的比賽，可以用 Kaggle 補回特徵檔：

```bat
:: 1. 下載 Kaggle 資料集 eoinamoore/historical-nba-data-and-player-box-scores
::    裡面的 Games.csv 與 TeamStatistics.csv
:: 2. 重建特徵，輸出到暫存目錄（不要直接輸出到 backend，會蓋掉 repo 裡的歷史檔）
python backend\build_historical_features.py --games Games.csv --team-stats TeamStatistics.csv --out-dir %TEMP%\backfill
:: 3. 重訓時用 --extra-csv 補進去（與現有資料重複的比賽會自動去重）
python backend\refit_cycle.py --history-json predictions_history.json --extra-csv %TEMP%\backfill\historical_features_all.csv
```

限制：Kaggle 約一天延遲、夜間更新偶爾不穩；補資料時記錄快照日期
（`build_historical_features.py` 會寫進 CSV 的 `snapshotDate` 欄位）。
補回的比賽只有特徵值與結果，沒有 App 預測當下的其他資訊，
只能進重訓，不能還原當時的線上學習。

### 學習是怎麼發生的（背景）

你的電腦不是 24 小時開著，所以這套系統完全沒有排程或背景工作。
學習只在三個時機發生：

1. **每場比賽結算時學一點（線上微調）**：比賽打完、ESPN 回報終場比分，
   App 會用「預測當下存下的特徵值」對權重做一次很小的修正
   （probit 梯度更新，學習率很小，單場勝率變動不超過約 2 個百分點）。
   同一場只學一次，學完會標記，不會重複學。
2. **打開 App 時補學**：幾天沒開 App，下次打開時把這幾天結算的比賽
   按日期順序一次補學。補學的結果跟天天開機一模一樣（順序只看日期，
   不看你什麼時候開機），所以關機幾天不會漏學、也不會學錯。
   每場更新完立刻寫回，不用等全部補完；中途關掉 App，下次從第一場
   還沒學過的繼續。
3. **手動完整重訓（約累積 100 場新比賽做一次）**：用全部歷史數據
   （三季 2802 場＋App 累積的所有比賽）重新擬合權重。
   候選權重必須在「最近 100 場」上 Brier 和 logLoss 都贏過目前的線上權重，
   才採用；否則正式權重不動。沒有排程，何時做由你決定；
   腳本會先算累積了幾場，未達約 100 場會提醒你先等等（加 `--force` 可強制執行）。

權重分成兩段：**基礎權重**存在 `backend/model_weights.json`（只有完整重訓會改，
走 PR、由你合併）；**線上調整量（delta）** 存在瀏覽器的 localStorage
（`nba-online-weights-v1`）。預測用的是「基礎權重＋delta」。
完整重訓採用新基礎權重後，delta 會自動歸零重學（前端讀到 `baseVersion` 換了就會歸零）。

安全機制：

- **硬上限**：每個權重的 delta 都有上限（主場 ±0.5、Net ±0.20、主 B2B ±1.0、
  客 B2B ±1.0、動量 ±0.5、eFG ±0.05），推到上限就停住，不會失控。
- **正則化拉回**：delta 每一場都會被拉回一點（半衰期約 350 場），
  沒有新證據支持時慢慢回到基礎權重。
- **自動退回**：如果線上權重在最近 50 場上 Brier 比基礎權重差超過 0.01
  **且** logLoss 差超過 0.02，App 會自動丟棄 delta 回到基礎權重。
- **新賽季熱身**：新賽季前 30 場學習率減半（開季數據不穩，先觀望）。

### 電腦關機、沒開 App 會怎樣？

- 什麼都不會丟：預測紀錄與 delta 都存在這台電腦的瀏覽器資料裡，關機不會不見。
- 唯一損失：關機期間打完的比賽，App 沒開著就沒留下「賽前預測紀錄」，
  沒有特徵值就不能進重訓（只能做 Platt 校準）。
  漏掉的比賽可以用 `backend/build_historical_features.py` 從 Kaggle 補回
  （見上方「補回漏掉的比賽」），但 Kaggle 約有一天延遲、夜間更新偶爾不穩，
  補資料時要記錄快照日期。
- 歷史特徵 CSV 只到 2026 年 12 月 6 日（`backend/historical_features_all.csv`
  另有 6 場 12/7–8 的比賽），ESPN 只提供近期數據，已經打完的比賽
  重建不出特徵值；新比賽的累積從「預測紀錄開始存特徵值」的那天起算。

### 備份與還原

- **備份**：每次重訓前匯出一次 JSON，每月至少備份一次。
  匯出的 JSON 同時包含預測紀錄與線上學習狀態（baseVersion、delta、已學場數），
  拿它就能完整還原。
- **還原**：在 App「預測紀錄」頁匯入備份的 JSON，紀錄會合併進來；
  線上學習狀態也會還原（只有匯入的狀態比目前的還新時才會覆蓋，
  舊備份不會蓋掉比較新的進度）。
- **換電腦**：把 JSON 備份帶過去匯入即可；但要注意，換電腦後 ESPN 的
  即時數據與球隊基礎數據要重新抓，舊電腦的 localStorage 不會跟著走。

### 誠實限制（先講清楚，才不會誤會）

- 準確率天花板約 68–70%，現在約 64–65%；持續學習一季大約只能把
  Brier 改善 0.002–0.005。不要期待準確率衝到 80–90%，那不是這個模型做得到的。
- 回測只能驗證「機率準不準」，不能驗證「照著買賺不賺」
  （歷史台彩賠率沒有公開存檔，無法對帳投注報酬）。
- 重訓改成手動後，跟上狀態的速度取決於你多久做一次；
  拖久一點也沒關係，只是適應得慢一點，線上學習仍在持續微調。
- 線上學習只調整 5 項特徵的權重（netDiff、主／客 B2B、動量、eFG）；
  傷兵、高原、四因子其餘三項（失誤／籃板／罰球）是前端公式的額外調整，
  不參與學習。

## 專案結構

```text
src/
  App.tsx                  # 主程式：分頁切換、選取比賽、自動/手動狀態、預測紀錄的存取
  components/
    LiveScoreboardBar.tsx  # 上方近期賽程列
    PreGameView.tsx        # 賽前預測：選隊、情報、情勢拆解
    InGameSimulator.tsx    # 即時模擬器（暫時拿掉未掛載，元件與測試保留）
    ProbabilityBar.tsx     # 勝率長條
    TeamPicker.tsx         # 可搜尋的球隊選單
    PredictionHistoryView.tsx  # 預測紀錄：指標、校準、列表、匯出/匯入
  data/teams.ts            # 30 支球隊基礎數據
  data/model_weights.json  # 訓練權重的前端副本（來源：backend/model_weights.json）
  lib/probability/         # 勝率模型（situationalModel.ts、trainedWeights.ts、onlineUpdate.ts）
  lib/predictionHistory.ts # 預測紀錄的存取、結算、指標、匯出/匯入、開 App 補算
  services/espnApi.ts      # ESPN 比分、賽程、傷兵抓取
backend/
  model_weights.json       # 模型權重（來源）
  train.py                 # 校準 / 重訓腳本（Python 標準函式庫 only）
  sample_training_data.csv # 10 場回測範例（僅供測試腳本）
  historical_features_train.csv / historical_features_test.csv / historical_features_all.csv
                           # 三季歷史特徵數據（2024-25＋2025-26＋2026-27）
  sequential_backtest.py   # 階段 0：順序回測（線上學習有沒有用的驗證）
  online_update.py         # 線上學習的 Python 對照實作（與 onlineUpdate.ts 同一套數學）
  history_json_to_csv.py   # 預測紀錄 JSON → 訓練用 CSV
  refit_cycle.py           # 階段 4：手動重訓循環（檢查 → 轉換 → 重訓 → 驗證 → 採用 → 報告）
  CONTINUOUS_LEARNING_BACKTEST_REPORT.md  # 階段 0 回測報告（雲端切片＋完整結果待補）
  CONTINUOUS_LEARNING_STARTING_WEIGHTS.md # 階段 1 起始權重替換程序與驗證表
  CONTINUOUS_LEARNING_REPORT.md           # 每次重訓的報告（自動追加）
```

## 注意事項

- `node_modules/`、`dist/` 不應進版本控管（它們是安裝與打包後產生的檔案）。
- 勝率是模型估算值，僅供參考，不是投注建議。
