-- v33：股票频道播报（绑定频道后播报价格/手续费/预报新闻）
-- 一次性升级脚本：新增列。请勿重复执行 ALTER。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v33-stock-broadcast.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v33-stock-broadcast.sql

ALTER TABLE stock_config ADD COLUMN broadcast_channel_id TEXT NOT NULL DEFAULT '';
