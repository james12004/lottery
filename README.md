# NBA 勝率情勢分析引擎

> 這個專案雖然放在名為 `lottery` 的 repo 裡，但它不是樂透程式，而是一個 **NBA 勝率分析工具**：輸入兩支球隊，算出賽前勝率與預測讓分；比賽進行中，再根據即時比分與剩餘時間算出即時勝率。

## 功能

- **賽前情勢預測**：選客隊與主隊，自動帶入 ESPN 的賽程體能（背靠背 B2B）、傷兵名單，再結合攻防效率、四因子對位與近 10 場動能，算出雙方勝率、預測讓分與預測總分。
- **即時賽況勝率**：輸入目前比分與剩餘時間（或直接同步 ESPN 即時比分），看主隊勝率隨比賽進行的走勢曲線，關鍵時刻與垃圾時間會有提醒。
- **近期賽程列**：頁面上方會自動載入近期賽事，點一場比賽只會選取它，不會自動跳頁；再按提示裡的按鈕決定要看賽前預測還是即時勝率。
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

```bash
# 1. 取得程式碼
git clone https://github.com/james12004/lottery.git
cd lottery

# 2. 安裝依賴套件（第一次執行需要，之後不用重跑）
npm install

# 3. 啟動開發伺服器
npm run dev
```

啟動後在瀏覽器打開終端機顯示的網址，通常是：

```text
http://localhost:5173
```

改程式碼後頁面會自動重新整理，不用重開伺服器。

### Windows 使用者請注意

在 Windows 的命令提示字元（cmd）或 PowerShell 裡，`npm` 要寫成 `npm.cmd`，意思完全一樣：

```bash
# 安裝依賴套件（第一次執行需要）
npm.cmd install

# 啟動開發伺服器
npm.cmd run dev
```

如果 `npm.cmd` 也找不到，請確認 Node.js 已安裝，且安裝時有勾選「Add to PATH」；裝好後要重開終端機再試。

## 其他常用指令

```bash
npm run build    # 檢查 TypeScript 並打包正式版，產出到 dist/
npm run preview  # 在本機預覽打包好的正式版
npm run test     # 執行測試（vitest）
```

Windows 版（`npm` 改成 `npm.cmd`）：

```bash
npm.cmd run build
npm.cmd run preview
npm.cmd run test
```

## 使用方式（三步驟）

1. **選比賽**：在上方賽程列點一場比賽，或直接在「客隊 / 主隊」選單搜尋球隊（今日有比賽的球隊會排在最前面）。
2. **看賽前預測**：在「賽前情勢預測」頁籤看雙方勝率、預測讓分與總分，以及右邊的「情勢影響拆解」（「+」代表對主隊有利）。想自己假設狀況（例如某位球員缺陣、中立場地），可以打開「假設調整（What-if）」；上面會明確顯示現在是「自動偵測中（ESPN）」還是「手動微調中」，隨時可以按「恢復自動偵測」回到自動模式。
3. **看即時勝率**：比賽開始後切到「即時賽況勝率」頁籤，按「同步 ESPN 即時比分」，或直接輸入比分與剩餘時間，試算不同比分下的勝率變化。
4. **看過往預測、拿去訓練**：切到「預測紀錄」頁籤，看準確率與校準情形；要訓練時按「匯出 JSON」，再照上面「模型與訓練」一節跑 `backend/train.py`。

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

### 權重檔案

- 權重來源是 `backend/model_weights.json`（訓練日期、2701 場、準確率 68.76%、Brier 0.2005、logLoss 0.5857，以及主場 1.93、Net 評分 0.575、B2B、動能、eFG 等係數）。
- 前端用的是它的副本 `src/data/model_weights.json`，由 `src/lib/probability/trainedWeights.ts` 讀取；`src/lib/probability/situationalModel.ts` 不再寫死主場優勢等數字。
- 重新訓練後，請同步副本再測試：

```bash
cp backend/model_weights.json src/data/model_weights.json
npm run build
npm run test
```

Windows 版（`cp` 改成 `copy`，`npm` 改成 `npm.cmd`）：

```bash
copy backend\model_weights.json src\data\model_weights.json
npm.cmd run build
npm.cmd run test
```

### 在你的電腦上跑訓練

前置需求：Python 3（不需額外套件，只用標準函式庫）。Windows 使用者請注意：`python3` 通常要改成 `python`，如果 `python3` 沒反應就改用 `python`。

```bash
# 1. 先在 App「預測紀錄」頁按「匯出 JSON（給 train.py）」，存成 predictions-history.json
# 2. 只看結果，不寫檔：
python3 backend/train.py --input predictions-history.json --dry-run

# 3. 真的更新權重檔（只新增 / 更新 calibration 欄位，原始權重不動）：
python3 backend/train.py --input predictions-history.json --output backend/model_weights.json

# 4. 同步到前端並檢查：
cp backend/model_weights.json src/data/model_weights.json
npm run build
npm run test
```

Windows 版的步驟 2–4（`python3` 改成 `python`，`cp` 改成 `copy`，`npm` 改成 `npm.cmd`）：

```bash
python backend/train.py --input predictions-history.json --dry-run
python backend/train.py --input predictions-history.json --output backend/model_weights.json
copy backend\model_weights.json src\data\model_weights.json
npm.cmd run build
npm.cmd run test
```

預設是「校準」而非「重訓」：用已結算的比賽學一個 Platt scaling 校準（`a + b * logit(p)`），修正模型太自信或太保守的問題。校準結果存在權重檔的 `calibration` 欄位，前端下次開啟自動套用。

完整重訓權重（`--refit-weights`）需要 CSV 提供特徵欄位（`netDiff,homeB2B,awayB2B,momentumDiff,efgDiff`）且至少 50 場已結算比賽；資料不夠時腳本會明確拒絕並改做校準，不會假裝重訓成功。

```bash
python3 backend/train.py --input data.csv --refit-weights
```

Windows 版：`python backend/train.py --input data.csv --refit-weights`

### 範例資料（只能測腳本，不能當正式訓練）

`backend/sample_training_data.csv` 就是權重檔裡那 10 場真實回測，可用來測試腳本能不能跑：

```bash
python3 backend/train.py --input backend/sample_training_data.csv --dry-run
```

Windows 版：`python backend/train.py --input backend/sample_training_data.csv --dry-run`

10 場比賽遠遠不夠真正校準或重訓，跑出來的數字看看就好。請先讓 App 每天自動累積預測紀錄，至少 20 場以上再談校準，50 場以上再談重訓。

## 專案結構

```text
src/
  App.tsx                  # 主程式：分頁切換、選取比賽、自動/手動狀態、預測紀錄的存取
  components/
    LiveScoreboardBar.tsx  # 上方近期賽程列
    PreGameView.tsx        # 賽前預測：選隊、情報、情勢拆解
    InGameSimulator.tsx    # 即時模擬器：比分、時間、勝率走勢
    ProbabilityBar.tsx     # 勝率長條
    TeamPicker.tsx         # 可搜尋的球隊選單
    PredictionHistoryView.tsx  # 預測紀錄：指標、校準、列表、匯出/匯入
  data/teams.ts            # 30 支球隊基礎數據
  data/model_weights.json  # 訓練權重的前端副本（來源：backend/model_weights.json）
  lib/probability/         # 勝率模型（situationalModel.ts、trainedWeights.ts）
  lib/predictionHistory.ts # 預測紀錄的存取、結算、指標、匯出/匯入
  services/espnApi.ts      # ESPN 比分、賽程、傷兵抓取
backend/
  model_weights.json       # 模型權重（來源）
  train.py                 # 校準 / 重訓腳本（Python 標準函式庫 only）
  sample_training_data.csv # 10 場回測範例（僅供測試腳本）
```

## 注意事項

- `node_modules/`、`dist/` 不應進版本控管（它們是安裝與打包後產生的檔案）。
- 勝率是模型估算值，僅供參考，不是投注建議。
