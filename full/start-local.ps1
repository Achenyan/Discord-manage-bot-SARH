# Discord 综合管理 全量版 本地启动（PowerShell）
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
Write-Host '===== Discord 综合管理 全量版 本地启动 ====='
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host '[错误] 未检测到 Node.js，请先安装 https://nodejs.org' -ForegroundColor Red; exit 1
}
if (-not (Test-Path '.dev.vars')) {
  Copy-Item '.dev.vars.example' '.dev.vars'
  Write-Host '已生成 .dev.vars，请按需填写后重新运行。' -ForegroundColor Yellow; exit 1
}
if (-not (Test-Path 'node_modules')) { Write-Host '安装依赖...'; npm install }
Write-Host '初始化本地数据库...'; npm run db:init:local
Write-Host '启动本地服务（wrangler dev）...'; npm run dev
