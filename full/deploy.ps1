# 一键部署脚本（应用远程 D1 迁移 v3→v17 + 发布 Worker）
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
  'migration-v8-appeal-multi-evidence.sql',
  'migration-v9-db-performance.sql',
  'migration-v10-seniority.sql',
  'migration-v11-lottery-blank-prize.sql',
  'migration-v12-seniority-test-mode.sql',
  'migration-v13-checkin-rewards.sql',
  'migration-v14-shop-item-sort.sql',
  'migration-v15-notice-announcement.sql',
  'migration-v16-income-cards.sql',
  'migration-v17-shop-restock.sql',
  'migration-v18-activities.sql',
  'migration-v19-wardrobe.sql',
  'migration-v20-wardrobe-backfill.sql',
  'migration-v21-wardrobe-privilege.sql',
  'migration-v22-tasks.sql',
  'migration-v23-heat-pushes.sql',
  'migration-v24-seniority-access.sql',
  'migration-v25-seniority-perms.sql',
  'migration-v26-red-packets.sql',
  'migration-v27-red-packet-lucky.sql',
  'migration-v28-stock.sql',
  'migration-v29-stock-fee-news.sql',
  'migration-v30-stock-holdings.sql',
  'migration-v31-stock-short.sql',
  'migration-v32-stock-bets.sql'
)
foreach ($m in $migrations) {
  Write-Host "== 应用迁移 $m =="
  & node $w d1 execute discord-manage-db --remote --file=$m 2>&1 | Tee-Object -Variable out | Out-Host
  $code = $LASTEXITCODE
  if ($code -ne 0) {
    $text = ($out | Out-String)
    # 仅「重复对象/已存在」类错误可忽略；其余必须停止，绝不带病部署
    if ($text -match 'duplicate' -or $text -match 'already exists') {
      Write-Host "（$m 提示重复对象，视为已迁移，继续）"
    } else {
      Write-Host "迁移 $m 失败（退出码 $code），已中止后续部署。"
      Pop-Location
      exit $code
    }
  }
}

Write-Host '== 发布 Worker =='
& node $w deploy
$code = $LASTEXITCODE
Pop-Location
exit $code
