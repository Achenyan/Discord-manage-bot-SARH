-- AI改写：龙语 / 鱼八股 两套提示词与开关 + Deepseek翻译器 被施法者名单

ALTER TABLE llm_config ADD COLUMN longyu_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE llm_config ADD COLUMN yubagu_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE llm_config ADD COLUMN longyu_prompt TEXT NOT NULL DEFAULT '';
ALTER TABLE llm_config ADD COLUMN yubagu_prompt TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS deepseek_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);

-- 后台已添加的 Deepseek翻译器 标记为 DEEPSEEK 效果（兼容 Deepseek / DeepSeek / Deppseek 写法）
UPDATE props SET effect_type = 'DEEPSEEK'
 WHERE effect_type = '' AND (name LIKE '%eepseek%' OR name LIKE '%eppseek%');
