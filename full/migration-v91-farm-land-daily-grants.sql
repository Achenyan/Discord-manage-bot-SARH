-- FS农场 · 土地平衡调整：红土地每日自动肥料发放幂等记录
-- 每个红土地玩家每个自然日（Asia/Shanghai）每个发放项一条记录；delivered=0 待入包，delivered=1 已入包
-- grant_key：red_normal_fertilizer（普通肥料×5）/ red_advanced_fertilizer（高级肥料×1）
-- 错过自然日不补发；同一天并发或重复打开农场/供销社只发放一次
CREATE TABLE IF NOT EXISTS farm_daily_land_grants (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  grant_date TEXT NOT NULL,
  grant_key TEXT NOT NULL,
  item_id INTEGER NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  delivered INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, grant_date, grant_key)
);

CREATE INDEX IF NOT EXISTS idx_farm_daily_land_grants_date
  ON farm_daily_land_grants(guild_id, grant_date, delivered);
