# 一键部署脚本（应用远程 D1 迁移 + 发布 Worker）
# 前提：已通过 `wrangler login` 或设置 $env:CLOUDFLARE_API_TOKEN 完成认证
$ErrorActionPreference = 'Continue'
Push-Location $PSScriptRoot
$w = 'node_modules\wrangler\bin\wrangler.js'

Write-Host '== [1/2] 应用远程 D1 迁移 v3 -> v4（新增 role_id / grant_role_id 列）=='
& node $w d1 execute discord-manage-db --remote --file=migration-v3-to-v4.sql
Write-Host '（若提示 duplicate column name 表示已迁移过，可忽略）'

Write-Host '== [2/2] 发布 Worker =='
& node $w deploy
$code = $LASTEXITCODE
Pop-Location
exit $code
