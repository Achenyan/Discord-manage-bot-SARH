-- v44：空头爆仓点快照（开仓时算好，之后改配置不影响已开仓位）
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v44-short-liq-price.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v44-short-liq-price.sql

ALTER TABLE stock_shorts ADD COLUMN liq_price REAL;

-- 回填：按开仓时实际生效的规则还原爆仓点
-- （旧规则 = 开仓价 + 剩余保证金 ÷ (数量 × 杠杆)；新规则保证金 = 1倍×杠杆，算出来正好等于 开仓价 × (1 + 1/杠杆)）
UPDATE stock_shorts
   SET liq_price = open_price + margin_remaining / (quantity * leverage)
 WHERE status = 'OPEN'
   AND quantity > 0
   AND leverage > 0
   AND liq_price IS NULL;
