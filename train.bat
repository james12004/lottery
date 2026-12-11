@echo off
rem 第一次訓練：一鍵跑完回測、驗證重訓、正式重訓、同步前端、建置測試。
rem 用法：在專案資料夾裡點兩下，或打 train.bat；加 --smoke 只跑小切片驗證流程。
setlocal
chcp 65001 >nul
cd /d "%~dp0"

set SMOKE=0
if "%~1"=="--smoke" set SMOKE=1

echo ================================================
echo 第一次訓練：回測 → 驗證 → 重訓 → 同步 → 檢查
echo ================================================

if %SMOKE%==1 goto :step1
echo.
echo [第 0 步] 抓最新程式（git pull）……
git pull
if errorlevel 1 (
  echo.
  echo 失敗：git pull 沒成功，請先處理本地修改或網路問題，再重跑 train.bat。
  pause
  exit /b 1
)
echo 完成：程式已是最新。

:step1
echo.
if %SMOKE%==1 (
  echo [第 1 步] 冒煙測試：回測只跑前 20 場小切片……
  python backend\sequential_backtest.py --base-weights pr5 --games 20 --fit-iters 50 --skip-refit-sim --json-out %TEMP%\backtest_smoke.json
) else (
  echo [第 1 步] 跑完整回測（336 場，約 2 分鐘）……
  python backend\sequential_backtest.py --base-weights pr5 --json-out backend\backtest_full_336.json
)
if errorlevel 1 (
  echo.
  echo 失敗：回測腳本出錯了，請把上面的錯誤訊息貼給 Muse。
  pause
  exit /b 1
)
echo 完成：回測跑完了。回測只是檢查「一場一場學」有沒有用，不擋後面的重訓。

:step2
echo.
echo [第 2 步] 驗證重訓：用 2460 場訓、336 場測……
if %SMOKE%==1 (
  python backend\train.py --refit-weights --fit-on-all --fit-iters 50 --input backend\historical_features_train.csv --output %TEMP%\starting_candidate.json
) else (
  python backend\train.py --refit-weights --fit-on-all --input backend\historical_features_train.csv --output %TEMP%\starting_candidate.json
)
if errorlevel 1 (
  echo.
  echo 失敗：驗證重訓出錯了，請把上面的錯誤訊息貼給 Muse。
  pause
  exit /b 1
)
echo.
echo 正在判斷新權重有沒有比舊權重好（Brier 和 logLoss 都要贏）……
python backend\check_adoption.py --test backend\historical_features_test.csv --old-weights backend\model_weights.json --new-weights %TEMP%\starting_candidate.json
if not errorlevel 1 goto :adopt_ok
if %SMOKE%==1 (
  echo [冒煙測試] 採用判斷跑完了，結果是不採用（小切片上很正常），繼續驗證後面流程。
  goto :adopt_ok
)
echo.
echo 停在這裡：新權重沒有贏過舊權重，正式權重檔沒有動。
echo 如果覺得應該採用，請把上面的數字貼給 Muse 看。
pause
exit /b 1
:adopt_ok
echo 採用判斷通過，繼續。

:step3
echo.
if %SMOKE%==1 (
  echo [第 3 步] 冒煙測試：用全部 2802 場跑小次數重訓（寫到暫存檔，不動正式權重）……
  python backend\train.py --refit-weights --fit-on-all --fit-iters 50 --input backend\historical_features_all.csv --output %TEMP%\smoke_weights.json
) else (
  echo [第 3 步] 用全部 2802 場訓出正式起始權重……
  python backend\train.py --refit-weights --fit-on-all --input backend\historical_features_all.csv --output backend\model_weights.json
)
if errorlevel 1 (
  echo.
  echo 失敗：正式重訓出錯了，請把上面的錯誤訊息貼給 Muse。
  pause
  exit /b 1
)
echo 完成：起始權重訓好了。

:step4
echo.
echo [第 4 步] 把新權重同步到前端……
if %SMOKE%==1 (
  copy /Y %TEMP%\smoke_weights.json %TEMP%\smoke_frontend_weights.json >nul
) else (
  copy /Y backend\model_weights.json src\data\model_weights.json >nul
)
if errorlevel 1 (
  echo.
  echo 失敗：複製權重檔出錯了，請把上面的錯誤訊息貼給 Muse。
  pause
  exit /b 1
)
echo 完成：前端用的權重檔已經是新的了。

:step5
echo.
echo [第 5 步] 建置與測試……
npm.cmd run build
if errorlevel 1 (
  echo.
  echo 失敗：建置出錯了，請把上面的錯誤訊息貼給 Muse。
  pause
  exit /b 1
)
npm.cmd run test
if errorlevel 1 (
  echo.
  echo 失敗：測試出錯了，請把上面的錯誤訊息貼給 Muse。
  pause
  exit /b 1
)
echo 完成：建置與測試都通過。

:done
echo.
echo ================================================
echo 訓練完成！
if %SMOKE%==1 (
  echo [冒煙測試] 整條流程都跑通了，正式權重檔沒有動。
  python -c "import json; d=json.load(open(r'%TEMP%\smoke_weights.json')); print('冒煙測試產生的模型版本：', d.get('baseVersion'), '，訓練模式：', d.get('trainingMode'))"
) else (
  python -c "import json; d=json.load(open('backend/model_weights.json')); print('新模型版本：', d.get('baseVersion'), '，訓練模式：', d.get('trainingMode'))"
)
echo 接下來：跑 start.bat（點兩下）開網頁，權重已經連上了。
echo ================================================
pause
exit /b 0
