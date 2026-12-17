-- 道具效果类型 + 「说话像GPT」被施法目标的剩余次数
ALTER TABLE props ADD COLUMN effect_type TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS gptify_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);

-- 已添加的「GPT翻译器」道具标记为 GPTIFY 效果
UPDATE props SET effect_type = 'GPTIFY'
 WHERE effect_type = '' AND (name = 'GPT翻译器' OR effect LIKE '%GPT%');
