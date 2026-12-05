# 一键部署脚本（应用远程 D1 迁移 v3→v8 + 发布 Worker）
# 前提：已通过 `wrangler login` 或设置 $env:CLOUDFLARE_API_TOKEN 完成认证
$ErrorActionPreference = 'Continue'
Push-Location $PSScriptRoot
$w = 'node_modules\wrangler\bin\wrangler.js'

$migrations = @(
  'migration-v3-to-v4.sql',
  'migration-v4-bot-config.sql',
  'migration-v5-unrole-restore.sql',
  'migration-v6-appeals.sql',
  'migration-v7-appeal-role.sql',
  'migration-v8-appeal-multi-evidence.sql'
)
foreach ($m in $migrations) {
  Write-Host "== 应用迁移 $m =="
  & node $w d1 execute discord-manage-db --remote --file=$m
  Write-Host '（若提示 duplicate / already exists 表示已迁移过，可忽略）'
}

Write-Host '== 发布 Worker =='
& node $w deploy
$code = $LASTEXITCODE
Pop-Location
exit $code
