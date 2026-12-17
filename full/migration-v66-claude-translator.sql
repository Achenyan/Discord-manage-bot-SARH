-- Claude翻译器：被施法者的剩余次数 + 中文检测规则配置（单行）

CREATE TABLE IF NOT EXISTS claude_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);

CREATE TABLE IF NOT EXISTS claude_filter_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  simp INTEGER NOT NULL DEFAULT 1,
  trad INTEGER NOT NULL DEFAULT 1,
  punct INTEGER NOT NULL DEFAULT 1,
  regex TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO claude_filter_config (id, simp, trad, punct, regex) VALUES (1, 1, 1, 1, '');

-- 后台已添加的 Claude翻译器 标记为 CLAUDE 效果
UPDATE props SET effect_type = 'CLAUDE' WHERE effect_type = '' AND (name LIKE '%Claude%' OR name LIKE '%claude%');
