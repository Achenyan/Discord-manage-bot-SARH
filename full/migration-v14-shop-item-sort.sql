-- v14：商店商品拖拽排序（sort_order）
-- 一次性升级脚本：新增列 + 按每服务器内原 id 升序初始化连续序号 + 索引。请勿重复执行 ALTER。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v14-shop-item-sort.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v14-shop-item-sort.sql

ALTER TABLE seniority_shop_items ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;

-- 每个 guild 内按原 id 升序初始化为 1..N（关联子查询，绝不跨服务器混排）
UPDATE seniority_shop_items
SET sort_order = (
  SELECT COUNT(*) FROM seniority_shop_items t
  WHERE t.guild_id = seniority_shop_items.guild_id AND t.id <= seniority_shop_items.id
);

CREATE INDEX IF NOT EXISTS idx_seniority_shop_items_guild_sort
ON seniority_shop_items(guild_id, sort_order, id);
