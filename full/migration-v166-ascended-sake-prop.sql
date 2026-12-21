-- v166：升天·清酒注册为独立道具 ASCENDED_SAKE（效果同勇闯地府：给指定1名群友发随机讣告）；无新表/列，schema仍119表，可重复执行
INSERT INTO props (guild_id, name, emoji, effect, enabled, effect_type)
SELECT g.guild_id, '升天·清酒', '', '指定一个群友，使其发一张自己的讣告', 1, 'ASCENDED_SAKE'
FROM (SELECT DISTINCT guild_id FROM props) g
WHERE NOT EXISTS (SELECT 1 FROM props p WHERE p.guild_id = g.guild_id AND p.effect_type = 'ASCENDED_SAKE');

-- 旧作坊专用库存里的升天·清酒按1:1结转到独立道具背包（只处理已启用该道具的guild）
INSERT INTO prop_inventory (guild_id, user_id, prop_id, quantity, updated_at)
SELECT wi.guild_id, wi.user_id, p.id, wi.quantity, datetime('now')
FROM farm_workshop_inventory wi
JOIN props p ON p.guild_id = wi.guild_id AND p.effect_type = 'ASCENDED_SAKE' AND p.enabled = 1
WHERE wi.product_key = 'ascended_sake' AND wi.quantity > 0
ON CONFLICT(guild_id, user_id, prop_id) DO UPDATE SET quantity = prop_inventory.quantity + excluded.quantity, updated_at = datetime('now');

DELETE FROM farm_workshop_inventory
WHERE product_key = 'ascended_sake' AND quantity > 0
  AND EXISTS (SELECT 1 FROM props p WHERE p.guild_id = farm_workshop_inventory.guild_id AND p.effect_type = 'ASCENDED_SAKE' AND p.enabled = 1);
