@echo off
chcp 65001 >nul
title 英语陪跑 Agent

echo.
echo ==============================
echo 英语陪跑 Agent 正在启动
echo ==============================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo 未检测到 Node.js，请先安装 Node.js 后再运行本项目。
  echo.
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo 未检测到 npm，请先安装 Node.js 后再运行本项目。
  echo.
  pause
  exit /b 1
)

if not exist node_modules (
  echo 正在安装依赖，请稍候...
  call npm install
  if errorlevel 1 (
    echo.
    echo 依赖安装失败，请检查网络或 npm 环境。
    echo.
    pause
    exit /b 1
  )
)

echo.
echo 服务启动后，请在浏览器打开：
echo http://localhost:3000/
echo.

call npm run dev

pause
