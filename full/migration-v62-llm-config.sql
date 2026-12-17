-- 龙语改写（大模型）配置：单行表，后台设置页可改并开关
CREATE TABLE IF NOT EXISTS llm_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 0,
  api_key TEXT NOT NULL DEFAULT '',
  base_url TEXT NOT NULL DEFAULT 'https://api.deepseek.com/v1',
  model TEXT NOT NULL DEFAULT 'deepseek-chat',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
