-- 屎盆子：强制头衔（指定身份组，生效期间不可脱下，叠加计时，到期自动移除）

CREATE TABLE IF NOT EXISTS forced_titles (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);

UPDATE props SET effect_type = 'BADTITLE'
 WHERE effect_type = '' AND name LIKE '%屎盆子%';
