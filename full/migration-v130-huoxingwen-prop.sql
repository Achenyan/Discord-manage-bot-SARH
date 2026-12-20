-- v130：把满山红葡萄酒注册为道具（火星文，重度档+随机写法）；作坊领取改为道具背包并结转旧库存。
CREATE TABLE IF NOT EXISTS huoxingwen_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);

INSERT INTO props (guild_id, name, emoji, effect, effect_type, enabled)
SELECT '1512169941921562705', '满山红葡萄酒', '<:wine_bottle_manshanhong:1583959006785966162>',
       '对指定的一个群友使用，使其下5次说话变为火星文',
       'HUOXINGWEN', 1
WHERE NOT EXISTS (
  SELECT 1 FROM props WHERE guild_id = '1512169941921562705' AND effect_type = 'HUOXINGWEN'
);

UPDATE props
SET name = '满山红葡萄酒',
    emoji = '<:wine_bottle_manshanhong:1583959006785966162>',
    effect = '对指定的一个群友使用，使其下5次说话变为火星文',
    enabled = 1
WHERE guild_id = '1512169941921562705' AND effect_type = 'HUOXINGWEN';

INSERT INTO prop_inventory (guild_id, user_id, prop_id, quantity, updated_at)
SELECT w.guild_id, w.user_id, p.id, w.quantity, datetime('now')
FROM farm_workshop_inventory w
JOIN props p ON p.guild_id = w.guild_id AND p.effect_type = 'HUOXINGWEN' AND p.enabled = 1
WHERE w.product_key = 'wine_bottle_manshanhong' AND w.quantity > 0
  AND p.id = (
    SELECT MIN(p2.id) FROM props p2
    WHERE p2.guild_id = w.guild_id AND p2.effect_type = 'HUOXINGWEN' AND p2.enabled = 1
  )
ON CONFLICT(guild_id, user_id, prop_id) DO UPDATE SET
  quantity = prop_inventory.quantity + excluded.quantity,
  updated_at = datetime('now');

DELETE FROM farm_workshop_inventory
WHERE product_key = 'wine_bottle_manshanhong'
  AND EXISTS (
    SELECT 1 FROM props p
    WHERE p.guild_id = farm_workshop_inventory.guild_id
      AND p.effect_type = 'HUOXINGWEN' AND p.enabled = 1
  );
