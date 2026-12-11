@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo NBA 今日勝率清單啟動中，網頁馬上會自動打開……
echo （不要關掉這個視窗；要結束按 Ctrl+C。）
python app.py
if errorlevel 1 (
  echo.
  echo 啟動失敗。請確認電腦有裝 Python（在 cmd 打 python --version 能跑）。
  pause
)
