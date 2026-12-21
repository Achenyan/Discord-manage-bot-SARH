-- v144：青鸟啤酒注册为可用道具（acy 测试服；新增1表共113表）
-- 效果：对指定1名群友使用，使其下一次成功发起使用任意可用道具时，整次使用只抽1个随机次数/文字效果并对全部原目标生效。
-- 独立状态仅1层，重复使用重置为下1次不叠加；不与现有次数效果互斥，可被南瓜壳抵挡。
CREATE TABLE IF NOT EXISTS qingniao_next_prop_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);

INSERT INTO props (guild_id, name, emoji, effect, enabled, effect_type)
SELECT '1512169941921562705', '青鸟啤酒', '<:beer_bottle_qingniao:1584219160446115910>',
  '对指定的一名群友使用，使其下一次成功发起使用任意可用道具时，整次使用只抽1个随机次数/文字效果并对该次全部原目标生效（仅1层，重复使用重置为下1次不叠加，独立状态）',
  1, 'QINGNIAO_BEER'
WHERE NOT EXISTS (
  SELECT 1 FROM props WHERE guild_id = '1512169941921562705' AND effect_type = 'QINGNIAO_BEER'
);

-- 旧作坊专用库存里的青鸟啤酒按1:1结转到道具背包（只处理已启用青鸟道具的guild）
INSERT INTO prop_inventory (guild_id, user_id, prop_id, quantity, updated_at)
SELECT wi.guild_id, wi.user_id, p.id, wi.quantity, datetime('now')
FROM farm_workshop_inventory wi
JOIN props p ON p.guild_id = wi.guild_id AND p.effect_type = 'QINGNIAO_BEER' AND p.enabled = 1
WHERE wi.product_key = 'beer_bottle_qingniao' AND wi.quantity > 0
ON CONFLICT(guild_id, user_id, prop_id) DO UPDATE SET quantity = prop_inventory.quantity + excluded.quantity, updated_at = datetime('now');

DELETE FROM farm_workshop_inventory
WHERE product_key = 'beer_bottle_qingniao' AND quantity > 0
  AND EXISTS (SELECT 1 FROM props p WHERE p.guild_id = farm_workshop_inventory.guild_id AND p.effect_type = 'QINGNIAO_BEER' AND p.enabled = 1);
