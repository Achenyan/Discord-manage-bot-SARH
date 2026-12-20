-- v109：FS农场玩家个人偏好（每账号独立；缺省记录时框选播种默认开启、深色模式默认关闭）
CREATE TABLE IF NOT EXISTS farm_user_preferences (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  box_plant_select INTEGER NOT NULL DEFAULT 1,
  dark_mode INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
