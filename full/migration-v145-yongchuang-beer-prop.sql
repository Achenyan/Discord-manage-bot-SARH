-- v145：勇闯地府注册为可用道具（acy测试服；无新表/列，schema仍113表）
-- 效果：指定1名群友，在当前频道用频道Webhook以目标昵称/头像发送随机讣告（病因6选1、死因3选1独立等概率）。
INSERT INTO props (guild_id, name, emoji, effect, enabled, effect_type)
SELECT '1512169941921562705', '勇闯地府', '<:beer_bottle_yongchuang:1584219164917108738>',
  '对指定的一名群友使用，在当前频道用频道Webhook以该群友的昵称/头像发送一张讣告：病因6选1、死因3选1独立等概率，日期为使用时实时北京时间（YYYY年M月D日）',
  1, 'YONGCHUANG_BEER'
WHERE NOT EXISTS (
  SELECT 1 FROM props WHERE guild_id = '1512169941921562705' AND effect_type = 'YONGCHUANG_BEER'
);

-- 旧作坊专用库存里的勇闯地府按1:1结转到道具背包（只处理已启用该道具的guild）
INSERT INTO prop_inventory (guild_id, user_id, prop_id, quantity, updated_at)
SELECT wi.guild_id, wi.user_id, p.id, wi.quantity, datetime('now')
FROM farm_workshop_inventory wi
JOIN props p ON p.guild_id = wi.guild_id AND p.effect_type = 'YONGCHUANG_BEER' AND p.enabled = 1
WHERE wi.product_key = 'beer_bottle_yongchuang' AND wi.quantity > 0
ON CONFLICT(guild_id, user_id, prop_id) DO UPDATE SET quantity = prop_inventory.quantity + excluded.quantity, updated_at = datetime('now');

DELETE FROM farm_workshop_inventory
WHERE product_key = 'beer_bottle_yongchuang' AND quantity > 0
  AND EXISTS (SELECT 1 FROM props p WHERE p.guild_id = farm_workshop_inventory.guild_id AND p.effect_type = 'YONGCHUANG_BEER' AND p.enabled = 1);
