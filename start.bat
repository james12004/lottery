@echo off
rem 點兩下就開 App，網頁會自動打開（跟 npm.cmd run dev 一樣）。
setlocal
chcp 65001 >nul
cd /d "%~dp0"
echo 正在啟動 App，網頁馬上會自動打開……
echo （如果瀏覽器沒打開，自己開 http://localhost:5173 。要停止按 Ctrl+C。）
rem 背景等 dev server 能回應了，才打開瀏覽器，免得打開一個連不上的頁面。
start "" /min powershell -NoProfile -Command "for ($i = 0; $i -lt 60; $i++) { try { Invoke-WebRequest -UseBasicParsing http://localhost:5173 -TimeoutSec 2 | Out-Null; break } catch { Start-Sleep -Milliseconds 500 } }; Start-Process http://localhost:5173"
npm.cmd run dev
