@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ===== Discord 综合管理 全量版 本地启动 =====
where node >nul 2>nul
if errorlevel 1 ( echo [错误] 未检测到 Node.js，请先安装 https://nodejs.org & pause & exit /b 1 )
if not exist ".dev.vars" (
  copy ".dev.vars.example" ".dev.vars" >nul
  echo 已生成 .dev.vars，请按需填写后重新运行。
  pause
  exit /b 1
)
if not exist "node_modules" ( echo 安装依赖... & call npm install & if errorlevel 1 ( pause & exit /b 1 ) )
echo 初始化本地数据库...
call npm run db:init:local
echo 启动本地服务（wrangler dev）...
call npm run dev
pause
