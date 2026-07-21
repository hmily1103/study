@echo off
chcp 65001 >nul
cd /d %~dp0
set PORT=3010
echo 正在启动英语陪跑 Agent...
echo 服务地址: http://localhost:3010
start "" npm start
timeout /t 3 /nobreak >nul
start "" http://localhost:3010
echo 已尝试在浏览器打开。如果没有自动打开，请手动访问 http://localhost:3010
pause
