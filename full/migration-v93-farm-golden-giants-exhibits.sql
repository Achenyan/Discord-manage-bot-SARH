-- v93：金巨大化作物、金巨大化雕像仓库与农场展品配置
-- 旧的普通巨大化记录 is_gold=0；旧玩家默认未配置展品。
ALTER TABLE farm_giants ADD COLUMN is_gold INTEGER NOT NULL DEFAULT 0;
ALTER TABLE farm_players ADD COLUMN exhibit_key TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS farm_golden_statues (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  statue_key TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, statue_key)
);
