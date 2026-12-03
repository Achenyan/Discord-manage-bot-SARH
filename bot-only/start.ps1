# Discord 单 Bot 版 一键启动（PowerShell）
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
Write-Host '===== Discord 单 Bot 版 一键启动 ====='
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host '[错误] 未检测到 Node.js，请先安装 https://nodejs.org' -ForegroundColor Red
  exit 1
}
if (-not (Test-Path '.env')) {
  Copy-Item '.env.example' '.env'
  Write-Host '已生成 .env，请填写 DISCORD_TOKEN / CLIENT_ID / GUILD_ID 后重新运行。' -ForegroundColor Yellow
  exit 1
}
if (-not (Test-Path 'config\roles.json')) {
  Copy-Item 'config\roles.example.json' 'config\roles.json'
  Write-Host '已生成 config\roles.json，请填写身份组 ID 后重新运行。' -ForegroundColor Yellow
  exit 1
}
if (-not (Test-Path 'node_modules')) {
  Write-Host '正在安装依赖（首次运行）...'
  npm install
}
Write-Host '启动 Bot...'
node src/index.js
