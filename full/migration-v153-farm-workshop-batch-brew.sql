-- v153：农场作坊「一键酿酒」功能永久解锁表（仅先应用acy；schema114→115张表）
CREATE TABLE IF NOT EXISTS farm_workshop_feature_unlocks (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  feature_key TEXT NOT NULL,
  unlocked_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, feature_key)
);
