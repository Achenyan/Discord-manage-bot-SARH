-- 幻影坦克 + 恢复被覆盖的「猫娘翻译器」（原 id 9「猫娘翻译器」被改成「幻影坦克」）

INSERT INTO props (guild_id, name, emoji, effect, effect_type, enabled)
SELECT guild_id, '猫娘翻译器<:MN:1582383120177430669>', '<:maoniang:1582383120177430669>', '使一个群友接下来5次说话变成猫娘', 'CATGIRL', 1
  FROM props WHERE id = 9 AND name = '幻影坦克'
   AND NOT EXISTS (SELECT 1 FROM props WHERE effect_type = 'CATGIRL' AND name LIKE '%猫娘翻译器%') LIMIT 1;

UPDATE prop_inventory
   SET prop_id = (SELECT id FROM props WHERE effect_type = 'CATGIRL' AND name LIKE '%猫娘翻译器%' ORDER BY id DESC LIMIT 1)
 WHERE prop_id = 9
   AND EXISTS (SELECT 1 FROM props WHERE effect_type = 'CATGIRL' AND name LIKE '%猫娘翻译器%' AND id <> 9);

UPDATE seniority_shop_items
   SET prop_id = (SELECT id FROM props WHERE effect_type = 'CATGIRL' AND name LIKE '%猫娘翻译器%' ORDER BY id DESC LIMIT 1)
 WHERE item_type = 'PROP' AND name LIKE '%猫娘翻译器%' AND prop_id = 9
   AND EXISTS (SELECT 1 FROM props WHERE effect_type = 'CATGIRL' AND name LIKE '%猫娘翻译器%' AND id <> 9);

-- 幻影坦克：给对象扣上“接下来 N 条消息用伪装对象的名字+头像（+（伪装中））重发”的效果
UPDATE props SET effect_type = 'PHANTOM' WHERE id = 9 AND name = '幻影坦克' AND effect_type = '';

CREATE TABLE IF NOT EXISTS phantom_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  disguise_user_id TEXT NOT NULL DEFAULT '',
  disguise_name TEXT NOT NULL DEFAULT '',
  disguise_avatar TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
