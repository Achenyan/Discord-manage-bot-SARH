-- v148：夺命大乌苏注册为可用道具并新增大舌头次数表（acy测试服；schema113→114表）
-- 效果：目标接下来5条成功改写的说话变“大舌头”；仅汉字/假名逐字独立等概率复制2~5个；每个标点/换行前最后一个可复制字不复制。
CREATE TABLE IF NOT EXISTS wusu_stutter_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);

INSERT INTO props (guild_id, name, emoji, effect, enabled, effect_type)
SELECT '1512169941921562705', '夺命大乌苏', '<:beer_bottle_wusu:1584219162782208010>',
  '对指定的一名群友使用，使其接下来5次成功改写的说话变成大舌头：只把汉字/假名逐字独立等概率复制2~5个；每个标点/换行前最后一个可复制字不复制；链接/@提及/自定义表情/时间戳/代码/Markdown格式原样保留；不入随机池',
  1, 'WUSU_STUTTER'
WHERE NOT EXISTS (
  SELECT 1 FROM props WHERE guild_id = '1512169941921562705' AND effect_type = 'WUSU_STUTTER'
);

-- 旧作坊专用库存里的夺命大乌苏按1:1结转到道具背包（只处理已启用该道具的guild）
INSERT INTO prop_inventory (guild_id, user_id, prop_id, quantity, updated_at)
SELECT wi.guild_id, wi.user_id, p.id, wi.quantity, datetime('now')
FROM farm_workshop_inventory wi
JOIN props p ON p.guild_id = wi.guild_id AND p.effect_type = 'WUSU_STUTTER' AND p.enabled = 1
WHERE wi.product_key = 'beer_bottle_wusu' AND wi.quantity > 0
ON CONFLICT(guild_id, user_id, prop_id) DO UPDATE SET quantity = prop_inventory.quantity + excluded.quantity, updated_at = datetime('now');

DELETE FROM farm_workshop_inventory
WHERE product_key = 'beer_bottle_wusu' AND quantity > 0
  AND EXISTS (SELECT 1 FROM props p WHERE p.guild_id = farm_workshop_inventory.guild_id AND p.effect_type = 'WUSU_STUTTER' AND p.enabled = 1);
