@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ===== Discord 单 Bot 版 一键启动 =====
where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Node.js，请先安装： https://nodejs.org
  pause
  exit /b 1
)
if not exist ".env" (
  copy ".env.example" ".env" >nul
  echo 已生成 .env，请填写 DISCORD_TOKEN / CLIENT_ID / GUILD_ID 后重新运行。
  pause
  exit /b 1
)
if not exist "config\roles.json" (
  copy "config\roles.example.json" "config\roles.json" >nul
  echo 已生成 config\roles.json，请填写身份组 ID 后重新运行。
  pause
  exit /b 1
)
if not exist "node_modules" (
  echo 正在安装依赖（首次运行）...
  call npm install
  if errorlevel 1 ( echo 依赖安装失败 & pause & exit /b 1 )
)
echo 启动 Bot...
node src\index.js
pause
