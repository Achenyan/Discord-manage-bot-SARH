-- 成员消息改写：处理记录 + 频道 webhook 缓存（webhook 用于以原作者名/头像重发）
CREATE TABLE IF NOT EXISTS message_rewrites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL UNIQUE,
  author_id TEXT,
  author_name TEXT,
  original_content TEXT,
  converted_content TEXT,
  status TEXT NOT NULL DEFAULT 'DONE',
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS message_rewrite_webhooks (
  channel_id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  webhook_id TEXT NOT NULL,
  token TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
