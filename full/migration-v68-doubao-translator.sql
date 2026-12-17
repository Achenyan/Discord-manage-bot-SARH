-- AI改写：豆包腔提示词与开关 + 豆包翻译器 被施法者名单

ALTER TABLE llm_config ADD COLUMN doubao_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE llm_config ADD COLUMN doubao_prompt TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS doubao_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);

-- 后台已添加的 豆包翻译器 标记为 DOUBAO 效果
UPDATE props SET effect_type = 'DOUBAO'
 WHERE effect_type = '' AND name LIKE '%豆包%';
