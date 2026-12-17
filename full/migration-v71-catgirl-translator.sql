-- 猫娘翻译器：被施法者剩余次数（纯文本转换，不调大模型）

CREATE TABLE IF NOT EXISTS catgirl_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);

UPDATE props SET effect_type = 'CATGIRL'
 WHERE effect_type = '' AND name LIKE '%猫娘翻译器%';
