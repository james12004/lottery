# 持續學習：階段 1 起始權重替換

> 目標：把 2026-12-06 的固定舊權重，換成「用全部三季歷史數據重訓出來」
> 的起始權重，當作持續學習的基礎權重（base）。
> **這份文件是程序與驗證表，雲端沒有跑完整重訓、沒有寫權重檔；**
> 完整重訓由使用者在自己電腦跑，跑完把結果填進下面的表格。

## 為什麼要換起始權重

- 舊權重（2026-12-06，2701 場）是當時用 2024-25＋2025-26＋2026-27 前段
  訓出來的，但訓練過程與數據沒有留在 repo 裡（只有權重與指標），
  之後的手動重訓需要一個「全部數據都在 repo 裡、可重現」的起點。
- 新起始權重用 `backend/historical_features_all.csv`（三季全部 2802 場：
  訓練切分 2460＋測試 336＝2796，另有 6 場 12/7–8 的比賽）訓出，
  訓練數據、腳本、驗證結果全部留在 repo 裡，之後每次重訓都是同一個流程。

## 程序（Windows，repo 根目錄，一步一步做）

### 第 1 步：時間切分驗證（先確認新權重不比舊權重差）

用 2024-25＋2025-26（2460 場）擬合，在 2026-27 的 336 場上驗證，
跟舊權重比：

```bat
python backend\train.py --refit-weights --fit-on-all --input backend\historical_features_train.csv --output %TEMP%\starting_candidate.json
python backend\evaluate_weights.py --test backend\historical_features_test.csv --old-weights backend\model_weights.json --new-weights %TEMP%\starting_candidate.json
```

- `--fit-on-all`：2460 場全部拿去擬合，不留內部驗證切分
  （驗證用的是另外 336 場，不需要內部切分）。
- `evaluate_weights.py` 印出的 `new_frontend_no_cal`（不做校準）才是
  要比較的數字；`new_frontend_with_cal` 有套 Platt 校準，會把差距抹平，
  只當參考。
- 判斷：新權重在 336 場上的 Brier 與 logLoss「不比舊權重差太多」就可以繼續
  （這一步只是確認沒有退步；PR #5 的完整驗證已經證明兩組權重幾乎打平，
  見下方「已驗證的參考數字」）。

### 第 2 步：用全部三季數據訓出最終起始權重

```bat
python backend\train.py --refit-weights --fit-on-all --input backend\historical_features_all.csv --output backend\model_weights.json
copy backend\model_weights.json src\data\model_weights.json
```

- `train.py` 會自動寫入 `trainingMode: "continuous-learning-base-v1"` 與
  `baseVersion: "cl-base-<當天日期>"`（例如 `cl-base-2026-12-20`）。
  前端讀到 `baseVersion` 變化時，會把瀏覽器裡的線上 delta 歸零
  （舊 delta 是對應舊基礎權重的，不能沿用）。
- 兩個權重檔都要換，保持一致。
- 擬合約需 20–30 秒（2802 場 × 3000 次梯度下降，純 Python）。

### 第 3 步：確認與提交

```bat
npm.cmd run build
npm.cmd run test
```

兩個都通過後，把 `backend/model_weights.json` 與
`src/data/model_weights.json` 的變更開一個 PR（或併進手動重訓的 PR），
由使用者合併。合併後把驗證結果填進下面的表格。

## 已驗證的參考數字（PR #5，2026-12-10，時間切分 2460 訓／336 測）

PR #5 的完整重訓驗證已經跑過一次同樣的時間切分（基礎權重就是那次算出來的）：

| 模型 | 準確率 | Brier | logLoss |
|---|---:|---:|---:|
| 舊權重（2026-12-06） | 0.6399 | 0.2172 | 0.6237 |
| 新權重（PR #5 重訓） | 0.6429 | 0.2173 | 0.6247 |

- 兩組幾乎打平（Brier 差 0.0001、logLoss 差 0.001），沒有誰明顯贏。
  這是預期中的結果：舊權重本來就是用同樣的三季數據訓出來的，
  沒有新資訊，只是換一個「可重現」的起點。
- 所以第 1 步的驗證重點是「確認沒有退步」，不是「要求新權重贏」。

## 驗證表（使用者跑完後填）

- [ ] 第 1 步時間切分驗證（2460 訓／336 測，`evaluate_weights.py` 的 `new_frontend_no_cal`）：
  - 舊權重：準確率 ___，Brier ___，logLoss ___
  - 新權重（未校準）：準確率 ___，Brier ___，logLoss ___
  - 新權重（有校準，僅參考）：準確率 ___，Brier ___，logLoss ___
  - 結論：___（沒有退步／退步了，原因 ___）
- [ ] 第 2 步最終起始權重（全部 2802 場，`--fit-on-all`）：
  - 主場 ___、Net ___、主 B2B ___、客 B2B ___、動量 ___、eFG ___、σ 11.5
  - `trainingMode`：___、`baseVersion`：___
  - 訓練集內部指標（樣本內估計，偏樂觀，僅供參考）：
    準確率 ___，Brier ___，logLoss ___
- [ ] `npm.cmd run build`：通過／失敗（___）
- [ ] `npm.cmd run test`：___／___ 通過
- [ ] PR 連結：___（已合併／待合併）

## 動量權重符號翻轉的說明

重訓出來的動量權重是 **−0.62**，舊權重是 **+1.53**，符號相反。
這不是 bug，是 **netDiff 與 efgDiff 高度相關（相關係數 0.658）造成的共線性**：

- Net Rating 本來就已經包含了一支球隊最近的狀態（eFG 高的球隊 Net 通常也高），
  所以「動量」與「Net＋eFG」在解釋勝負時高度重疊。
- 迴歸在高度重疊的變數之間分配權重時，個別係數會變得不穩定、甚至翻轉符號，
  但整體預測（5 項加總）幾乎不變——PR #5 的驗證數字證明了這一點
  （兩組權重在 336 場上的 Brier 只差 0.0001）。
- 處理方式：**不要單看動量權重的符號**，看整體指標；
  線上學習的動量 delta 上限收得比其他項緊（±0.5），避免它在共線性下亂漂。
  未來若加入球員層級特徵（交易／傷兵／先發陣容），動量項可能會被取代或重新定義。

## 注意事項

- 起始權重替換後，瀏覽器裡的線上 delta 會歸零（baseVersion 換了），
  這是設計好的：delta 是對應舊基礎權重的，換基礎就重學。
- 換權重前，先在 App「預測紀錄」頁匯出一次 JSON 備份
  （預測紀錄本身不受影響，只是 delta 歸零）。
- 如果第 1 步驗證發現新權重明顯退步（Brier 差超過 0.005），先不要換，
  把數字貼到 PR 或回報，檢查是不是數據或流程出了問題。
