-- v165：日式清酒注册为道具 TAISA_TRANSLATOR（大佐/协和语），5次，进入烂番茄/不可描述/青鸟随机池
CREATE TABLE IF NOT EXISTS taisa_translator_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);

INSERT INTO props (guild_id, name, emoji, effect, enabled, effect_type)
SELECT g.guild_id, '日式清酒', '', '使指定一个群友下5次说话像大佐', 1, 'TAISA_TRANSLATOR'
FROM (SELECT DISTINCT guild_id FROM props) g
WHERE NOT EXISTS (SELECT 1 FROM props p WHERE p.guild_id = g.guild_id AND p.effect_type = 'TAISA_TRANSLATOR');

-- 旧作坊专用库存里的日式清酒按1:1结转到道具背包（只处理已启用该道具的guild）
INSERT INTO prop_inventory (guild_id, user_id, prop_id, quantity, updated_at)
SELECT wi.guild_id, wi.user_id, p.id, wi.quantity, datetime('now')
FROM farm_workshop_inventory wi
JOIN props p ON p.guild_id = wi.guild_id AND p.effect_type = 'TAISA_TRANSLATOR' AND p.enabled = 1
WHERE wi.product_key = 'japanese_sake' AND wi.quantity > 0
ON CONFLICT(guild_id, user_id, prop_id) DO UPDATE SET quantity = prop_inventory.quantity + excluded.quantity, updated_at = datetime('now');

DELETE FROM farm_workshop_inventory
WHERE product_key = 'japanese_sake' AND quantity > 0
  AND EXISTS (SELECT 1 FROM props p WHERE p.guild_id = farm_workshop_inventory.guild_id AND p.effect_type = 'TAISA_TRANSLATOR' AND p.enabled = 1);
