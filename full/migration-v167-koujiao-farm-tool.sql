-- v167：玖弦口嚼酒注册为农具 KOUJIAO_SAKE（隐藏商品行，不上架供销社；工坊领取直接进农具背包）
-- 对普通作物任意生长阶段/普通巨大化使用：按该作物道具化配置直接变异，当刻预计产量×1.5向下取整并立即锁定。无新表/列，schema仍119表，可重复执行。
INSERT INTO seniority_shop_items (guild_id, shop_key, name, price, role_id, item_type, tool_kind, enabled, sort_order)
SELECT g.guild_id, 'farm', '玖弦口嚼酒（剧毒之物）', 0, '', 'FARM_TOOL', 'KOUJIAO_SAKE', 0,
  (SELECT COALESCE(MAX(x.sort_order), 0) + 1 FROM seniority_shop_items x WHERE x.guild_id = g.guild_id AND x.shop_key = 'farm')
FROM (SELECT DISTINCT guild_id FROM seniority_shop_items WHERE shop_key = 'farm') g
WHERE NOT EXISTS (
  SELECT 1 FROM seniority_shop_items s
  WHERE s.guild_id = g.guild_id AND s.shop_key = 'farm' AND s.item_type = 'FARM_TOOL' AND UPPER(TRIM(s.tool_kind)) = 'KOUJIAO_SAKE'
);

-- 旧作坊库存里的玖弦口嚼酒按1:1结转到农具背包并删除旧作坊行
INSERT INTO farm_tool_inventory (guild_id, user_id, item_id, quantity, updated_at)
SELECT wi.guild_id, wi.user_id, s.id, wi.quantity, datetime('now')
FROM farm_workshop_inventory wi
JOIN seniority_shop_items s ON s.guild_id = wi.guild_id AND s.shop_key = 'farm' AND s.item_type = 'FARM_TOOL' AND UPPER(TRIM(s.tool_kind)) = 'KOUJIAO_SAKE'
WHERE wi.product_key = 'jiuxian_koujiao_sake' AND wi.quantity > 0
ON CONFLICT(guild_id, user_id, item_id) DO UPDATE SET quantity = farm_tool_inventory.quantity + excluded.quantity, updated_at = datetime('now');

DELETE FROM farm_workshop_inventory
WHERE product_key = 'jiuxian_koujiao_sake' AND quantity > 0
  AND EXISTS (SELECT 1 FROM farm_tool_inventory ft JOIN seniority_shop_items s ON s.guild_id = ft.guild_id AND s.id = ft.item_id AND UPPER(TRIM(s.tool_kind)) = 'KOUJIAO_SAKE' WHERE ft.guild_id = farm_workshop_inventory.guild_id AND ft.user_id = farm_workshop_inventory.user_id);
