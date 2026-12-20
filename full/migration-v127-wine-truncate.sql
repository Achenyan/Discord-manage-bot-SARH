-- v127：把洗脚用红酒注册为次数道具；领取路径改为道具背包，已有作坊库存按持有人转换。
CREATE TABLE IF NOT EXISTS wine_truncate_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);

INSERT INTO props (guild_id, name, emoji, effect, effect_type, enabled)
SELECT '1512169941921562705', '洗脚用红酒', '',
       '对指定的群友使用，使其下5次说话随机截断几个字',
       'WINE_TRUNCATE', 1
WHERE NOT EXISTS (
  SELECT 1 FROM props WHERE guild_id = '1512169941921562705' AND effect_type = 'WINE_TRUNCATE'
);

UPDATE props
SET name = '洗脚用红酒',
    effect = '对指定的群友使用，使其下5次说话随机截断几个字',
    enabled = 1
WHERE guild_id = '1512169941921562705' AND effect_type = 'WINE_TRUNCATE';

-- 只转换有唯一启用道具定义的服务器；同一持有人合并到其道具背包。
INSERT INTO prop_inventory (guild_id, user_id, prop_id, quantity, updated_at)
SELECT w.guild_id, w.user_id, p.id, w.quantity, datetime('now')
FROM farm_workshop_inventory w
JOIN props p ON p.guild_id = w.guild_id AND p.effect_type = 'WINE_TRUNCATE' AND p.enabled = 1
WHERE w.product_key = 'wine_bottle_foot_soak' AND w.quantity > 0
  AND p.id = (
    SELECT MIN(p2.id) FROM props p2
    WHERE p2.guild_id = w.guild_id AND p2.effect_type = 'WINE_TRUNCATE' AND p2.enabled = 1
  )
ON CONFLICT(guild_id, user_id, prop_id) DO UPDATE SET
  quantity = prop_inventory.quantity + excluded.quantity,
  updated_at = datetime('now');

DELETE FROM farm_workshop_inventory
WHERE product_key = 'wine_bottle_foot_soak'
  AND EXISTS (
    SELECT 1 FROM props p
    WHERE p.guild_id = farm_workshop_inventory.guild_id
      AND p.effect_type = 'WINE_TRUNCATE' AND p.enabled = 1
  );
