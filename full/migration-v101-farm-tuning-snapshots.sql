-- v101：FS农场统一数值配置 + 只影响之后新状态的快照
CREATE TABLE IF NOT EXISTS farm_game_config (
  guild_id TEXT PRIMARY KEY,
  config_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- 新形成的巨大化/极巨化保存当时采收倍率；旧记录回填为调整后的现行倍率。
ALTER TABLE farm_giants ADD COLUMN reward_multiplier REAL;
UPDATE farm_giants SET reward_multiplier = CASE WHEN COALESCE(is_gigantamax, 0) = 1 THEN 9 ELSE 4 END WHERE reward_multiplier IS NULL;
-- 新沤肥快照记录是否使用金锄头；旧快照按旧规则 +200% 识别。
ALTER TABLE farm_plot_buffs ADD COLUMN is_golden INTEGER NOT NULL DEFAULT 0;
UPDATE farm_plot_buffs SET is_golden = 1 WHERE COALESCE(compost_bonus_pct, 0) >= 200;
-- 新种下的作物保存所在地块环境；空串=旧作物，始终按迁移前默认土地数值计算。
ALTER TABLE farm_plots ADD COLUMN land_snapshot TEXT NOT NULL DEFAULT '';
-- 每次晴天生效时保存当时的生长加成；旧事件空数组=按旧默认 +50% 计算。
ALTER TABLE farm_plots ADD COLUMN weather_sun_bonus_pcts TEXT NOT NULL DEFAULT '[]';
-- 离线会话快照；NULL=升级前已开启的旧会话，按旧默认120分钟/50%/30分钟结算。
ALTER TABLE farm_players ADD COLUMN offline_period_ms INTEGER;
ALTER TABLE farm_players ADD COLUMN offline_yield_pct REAL;
ALTER TABLE farm_players ADD COLUMN offline_popup_min_ms INTEGER;
-- 拜访会话快照；NULL=升级前旧会话，按旧默认4次/60分钟/减产50%/巨大化4倍/留言30字。
ALTER TABLE farm_visits ADD COLUMN max_interactions INTEGER;
ALTER TABLE farm_visits ADD COLUMN cooldown_minutes INTEGER;
ALTER TABLE farm_visits ADD COLUMN theft_penalty_pct REAL;
ALTER TABLE farm_visits ADD COLUMN giant_steal_base_multiplier REAL;
ALTER TABLE farm_visits ADD COLUMN message_max_chars INTEGER;
