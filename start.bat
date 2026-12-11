@echo off
rem 點兩下就開 App（跟 npm.cmd run dev 一樣）。
setlocal
chcp 65001 >nul
cd /d "%~dp0"
echo 正在啟動 App……
echo 打開 http://localhost:5173
echo （要停止按 Ctrl+C。）
npm.cmd run dev
