# 一键部署脚本（应用远程 D1 迁移 v3→v17 + 发布 Worker）
# 前提：已通过 `wrangler login` 或设置 $env:CLOUDFLARE_API_TOKEN 完成认证
$ErrorActionPreference = 'Continue'
Push-Location $PSScriptRoot
$w = 'node_modules\wrangler\bin\wrangler.js'

$migrations = @(
  'migration-v3-to-v4.sql'
  'migration-v4-bot-config.sql'
  'migration-v5-unrole-restore.sql'
  'migration-v6-appeals.sql'
  'migration-v7-appeal-role.sql'
  'migration-v8-appeal-multi-evidence.sql'
  'migration-v9-db-performance.sql'
  'migration-v10-seniority.sql'
  'migration-v11-lottery-blank-prize.sql'
  'migration-v12-seniority-test-mode.sql'
  'migration-v13-checkin-rewards.sql'
  'migration-v14-shop-item-sort.sql'
  'migration-v15-notice-announcement.sql'
  'migration-v16-income-cards.sql'
  'migration-v17-shop-restock.sql'
  'migration-v18-activities.sql'
  'migration-v19-wardrobe.sql'
  'migration-v20-wardrobe-backfill.sql'
  'migration-v21-wardrobe-privilege.sql'
  'migration-v22-tasks.sql'
  'migration-v23-heat-pushes.sql'
  'migration-v24-seniority-access.sql'
  'migration-v25-seniority-perms.sql'
  'migration-v26-red-packets.sql'
  'migration-v27-red-packet-lucky.sql'
  'migration-v28-stock.sql'
  'migration-v29-stock-fee-news.sql'
  'migration-v30-stock-holdings.sql'
  'migration-v31-stock-short.sql'
  'migration-v32-stock-bets.sql'
  'migration-v33-stock-broadcast.sql'
  'migration-v34-stock-leverage.sql'
  'migration-v35-shop-limit-reset.sql'
  'migration-v36-sectors.sql'
  'migration-v37-stock-points-unique.sql'
  'migration-v38-multi-symbol.sql'
  'migration-v39-stock-push-log.sql'
  'migration-v40-interaction-claims.sql'
  'migration-v41-fee-threshold.sql'
  'migration-v42-main-round-quota.sql'
  'migration-v43-exposure-tax.sql'
  'migration-v44-short-liq-price.sql'
  'migration-v45-chicken-shit.sql'
  'migration-v46-sector-fee.sql'
  'migration-v47-sector-default-fee.sql'
  'migration-v48-redpacket-jishi.sql'
  'migration-v49-fs-index.sql'
  'migration-v50-fs-window.sql'
  'migration-v51-jishi-earn.sql'
  'migration-v52-stock-shop.sql'
  'migration-v53-chicken-shit-ledger.sql'
  'migration-v54-usage-daily.sql'
  'migration-v55-stock-chart-snap.sql'
  'migration-v56-sector-sort.sql'
  'migration-v57-push-log-fallback.sql'
  'migration-v58-vip-cards.sql'
  'migration-v59-stock-trade-rate.sql'
  'migration-v60-lottery-jishi-pool.sql'
  'migration-v61-message-rewrite.sql'
  'migration-v62-llm-config.sql'
  'migration-v63-props.sql'
  'migration-v64-prop-effect-gptify.sql'
  'migration-v65-shop-prize-prop.sql'
  'migration-v66-claude-translator.sql'
  'migration-v67-ai-rewrite-styles.sql'
  'migration-v68-doubao-translator.sql'
  'migration-v69-forced-title-shipenzi.sql'
  'migration-v70-milk-title.sql'
  'migration-v71-catgirl-translator.sql'
  'migration-v72-forced-title-pre-equipped.sql'
  'migration-v73-phantom-tank.sql'
  'migration-v74-farm-players.sql'
  'migration-v75-farm-crops.sql'
  'migration-v76-farm-growth.sql'
  'migration-v77-farm-actions.sql'
  'migration-v78-farm-shop.sql'
  'migration-v79-farm-shop-v2.sql'
  'migration-v80-farm-shop-seed-items.sql'
  'migration-v81-farm-weather.sql'
  'migration-v82-farm-fertilizer.sql'
  'migration-v83-farm-fertilizer-items.sql'
  'migration-v84-farm-drought-penalty.sql'
  'migration-v85-farm-giant.sql'
  'migration-v86-farm-crop-attributes.sql'
  'migration-v87-farm-recycle-seniority.sql'
  'migration-v88-farm-visits.sql'
  'migration-v89-farm-visit-theft.sql'
  'migration-v90-farm-golden-tools.sql'
  'migration-v91-farm-land-daily-grants.sql'
  'migration-v92-farm-visit-cooldown-activity.sql'
  'migration-v93-farm-golden-giants-exhibits.sql'
  'migration-v94-farm-offline-mode.sql'
  'migration-v95-farm-web-backgrounds.sql'
  'migration-v96-farm-visit-messages.sql'
  'migration-v97-farm-shop-bulk-quantity.sql'
  'migration-v98-golden-shovel-and-gold-tools.sql'
  'migration-v99-farm-reland-count.sql'
  'migration-v100-farm-gigantamax.sql'
  'migration-v101-farm-tuning-snapshots.sql'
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
