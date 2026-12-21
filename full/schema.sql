-- Discord 综合管理系统 · 当前全量幂等 schema 快照（由本仓库全部迁移后的数据库结构导出，供全新初始化与测试使用）
-- 后续结构变更请继续新增 migration-vN-*.sql，并在发布时更新本快照；不要只改这里。
CREATE TABLE IF NOT EXISTS appeal_role_grants (
  user_id    TEXT PRIMARY KEY,
  granted_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS appeal_votes (
  appeal_id  INTEGER NOT NULL,
  voter_id   TEXT NOT NULL,
  choice     TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (appeal_id, voter_id)
);
CREATE TABLE IF NOT EXISTS appeals (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  punishment_id  INTEGER NOT NULL,
  guild_id       TEXT,
  channel_id     TEXT NOT NULL,
  message_id     TEXT,
  appellant_id   TEXT NOT NULL,
  appellant_name TEXT NOT NULL,
  reason         TEXT NOT NULL,
  evidence_url   TEXT,
  status         TEXT NOT NULL DEFAULT 'OPEN',
  result         TEXT,
  votes_release  INTEGER NOT NULL DEFAULT 0,
  votes_aggravate INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  closes_at      TEXT NOT NULL,
  closed_at      TEXT
, evidence_urls TEXT);
CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id   TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  action     TEXT NOT NULL,                   -- 英文枚举: MODERATOR_ADD 等
  detail     TEXT,                            -- 中文可读描述
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS bot_config (
  key        TEXT PRIMARY KEY,
  value      TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS catgirl_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS kouqiu_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS wine_truncate_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS wine_reverse_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS huoxingwen_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS wusu_stutter_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS taisa_translator_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS chicken_shit (
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  amount     REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS chicken_shit_ledger (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id      TEXT NOT NULL,
  user_id       TEXT NOT NULL,
  delta         REAL NOT NULL,
  balance_after REAL NOT NULL,
  reason        TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  operation_id  TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS claude_filter_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  simp INTEGER NOT NULL DEFAULT 1,
  trad INTEGER NOT NULL DEFAULT 1,
  punct INTEGER NOT NULL DEFAULT 1,
  regex TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS claude_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS deepseek_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS doubao_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS farm_crops (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  name TEXT NOT NULL,
  emoji TEXT NOT NULL DEFAULT '',
  emoji_seedling TEXT NOT NULL DEFAULT '',
  emoji_growing TEXT NOT NULL DEFAULT '',
  emoji_flowering TEXT NOT NULL DEFAULT '',
  emoji_fruiting TEXT NOT NULL DEFAULT '',
  effect TEXT NOT NULL DEFAULT '',
  effect_type TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
, grow_seedling_minutes INTEGER NOT NULL DEFAULT 0, grow_growing_minutes INTEGER NOT NULL DEFAULT 0, grow_flowering_minutes INTEGER NOT NULL DEFAULT 0, harvest_amount INTEGER NOT NULL DEFAULT 1, attributes TEXT NOT NULL DEFAULT '[]', long_term INTEGER NOT NULL DEFAULT 0, ornamental INTEGER NOT NULL DEFAULT 0, grow_seed_minutes INTEGER NOT NULL DEFAULT 0, grow_wither_minutes INTEGER NOT NULL DEFAULT 0, fruit_name TEXT NOT NULL DEFAULT '');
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
CREATE TABLE IF NOT EXISTS farm_game_config (
  guild_id TEXT PRIMARY KEY,
  config_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS farm_giant_config (
  guild_id TEXT PRIMARY KEY,
  probability_pct REAL NOT NULL DEFAULT 5,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS farm_giant_rolls (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  block_key TEXT NOT NULL,
  crop_id INTEGER NOT NULL,
  plot_ids TEXT NOT NULL,
  rolled_mask INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, block_key)
);
CREATE TABLE IF NOT EXISTS farm_giants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  crop_id INTEGER NOT NULL,
  trigger_slot INTEGER NOT NULL,
  base_amount INTEGER NOT NULL,
  block_key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
, is_gold INTEGER NOT NULL DEFAULT 0, is_gigantamax INTEGER NOT NULL DEFAULT 0, reward_multiplier REAL, mutation_prop_id INTEGER NOT NULL DEFAULT 0, mutation_quantity INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS farm_gigantamax_rolls (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  block_key TEXT NOT NULL,
  crop_id INTEGER NOT NULL,
  plot_ids TEXT NOT NULL,
  center_slot INTEGER NOT NULL,
  success INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, block_key)
);
CREATE TABLE IF NOT EXISTS farm_gigantamax_statues (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  statue_key TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, statue_key)
);
CREATE TABLE IF NOT EXISTS farm_golden_statues (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  statue_key TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, statue_key)
);
CREATE TABLE IF NOT EXISTS farm_inventory (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  crop_id INTEGER NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, crop_id)
);
CREATE TABLE IF NOT EXISTS farm_offline_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  periods INTEGER NOT NULL,
  reward_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS farm_players (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  land TEXT NOT NULL DEFAULT '',
  claimed_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')), exhibit_key TEXT NOT NULL DEFAULT '', offline_mode INTEGER NOT NULL DEFAULT 0, offline_started_at INTEGER, background_key TEXT NOT NULL DEFAULT '', reland_count INTEGER NOT NULL DEFAULT 0, offline_period_ms INTEGER, offline_yield_pct REAL, offline_popup_min_ms INTEGER,
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS farm_plot_buffs (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  slot INTEGER NOT NULL,
  compost INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')), compost_bonus_pct INTEGER NOT NULL DEFAULT 100, is_golden INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, user_id, slot)
);
CREATE TABLE IF NOT EXISTS farm_plots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  slot INTEGER NOT NULL,
  crop_id INTEGER NOT NULL,
  planted_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')), weed_mask INTEGER NOT NULL DEFAULT 0, water_times TEXT NOT NULL DEFAULT '[]', weather_sun_events TEXT NOT NULL DEFAULT '[]', weather_harvest_mult REAL NOT NULL DEFAULT 1, weather_storm_hit INTEGER NOT NULL DEFAULT 0, weather_destroyed INTEGER NOT NULL DEFAULT 0, force_fruiting INTEGER NOT NULL DEFAULT 0, fert_mask INTEGER NOT NULL DEFAULT 0, fert_yield_pct INTEGER NOT NULL DEFAULT 0, fert_boost_events TEXT NOT NULL DEFAULT '[]', dry_mask INTEGER NOT NULL DEFAULT 0, dry_withered INTEGER NOT NULL DEFAULT 0, giant_id INTEGER NOT NULL DEFAULT 0, flowering_reset_at INTEGER NOT NULL DEFAULT 0, stolen_by TEXT NOT NULL DEFAULT '', land_snapshot TEXT NOT NULL DEFAULT '', weather_sun_bonus_pcts TEXT NOT NULL DEFAULT '[]', potato_mine INTEGER NOT NULL DEFAULT 0, state_version INTEGER NOT NULL DEFAULT 0, last_weather_event_id INTEGER NOT NULL DEFAULT 0, mutation_prop_id INTEGER NOT NULL DEFAULT 0, mutation_quantity INTEGER NOT NULL DEFAULT 0, mutation_rolled INTEGER NOT NULL DEFAULT 0, long_term_harvest_count INTEGER NOT NULL DEFAULT 0, food_yield_mult REAL NOT NULL DEFAULT 1,
  UNIQUE (guild_id, user_id, slot)
);
CREATE TABLE IF NOT EXISTS farm_seeds (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  crop_id INTEGER NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, crop_id)
);
CREATE TABLE IF NOT EXISTS farm_shop_costs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  item_id INTEGER NOT NULL,
  crop_id INTEGER NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1
, currency TEXT NOT NULL DEFAULT ''
, exhibit_key TEXT NOT NULL DEFAULT '', product_key TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS farm_tool_inventory (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  item_id INTEGER NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, item_id)
);
CREATE TABLE IF NOT EXISTS farm_visit_config (
  guild_id TEXT PRIMARY KEY,
  cooldown_minutes INTEGER NOT NULL DEFAULT 60,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS farm_visits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  visitor_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 4,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
, help_log TEXT NOT NULL DEFAULT '[]', steal_log TEXT NOT NULL DEFAULT '[]', activity_version INTEGER NOT NULL DEFAULT 0, notified_version INTEGER NOT NULL DEFAULT -1, activity_started_at TEXT, visitor_message TEXT NOT NULL DEFAULT '', message_notified INTEGER NOT NULL DEFAULT 0, max_interactions INTEGER, cooldown_minutes INTEGER, theft_penalty_pct REAL, giant_steal_base_multiplier REAL, message_max_chars INTEGER, mine_log TEXT NOT NULL DEFAULT '[]', help_remaining INTEGER NOT NULL DEFAULT 6, steal_remaining INTEGER NOT NULL DEFAULT 3, is_revenge INTEGER NOT NULL DEFAULT 0, revenge_visitor_id TEXT NOT NULL DEFAULT '', used_steal_ticket INTEGER NOT NULL DEFAULT 0, used_super_steal INTEGER NOT NULL DEFAULT 0, max_steal INTEGER, theft_yield_bonus_pct REAL NOT NULL DEFAULT 0, cooldown_reduction_minutes INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS farm_revenge_credits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  thief_id TEXT NOT NULL,
  source_visit_id INTEGER NOT NULL,
  source_at INTEGER NOT NULL,
  source_key TEXT NOT NULL UNIQUE,
  claim_key TEXT NOT NULL DEFAULT '',
  consumed_at TEXT,
  consumed_by_visit_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS farm_steal_ticket_state (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  tickets INTEGER NOT NULL DEFAULT 0,
  harvest_progress INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS farm_tech_tree_layouts (
  guild_id TEXT NOT NULL,
  crop_key TEXT NOT NULL,
  nodes_json TEXT NOT NULL DEFAULT '[]',
  revision INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, crop_key)
);
CREATE TABLE IF NOT EXISTS farm_tech_tree_unlocks (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  crop_key TEXT NOT NULL,
  node_id TEXT NOT NULL,
  unlocked_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, crop_key, node_id)
);
CREATE TABLE IF NOT EXISTS farm_workshop_settings (
  guild_id TEXT PRIMARY KEY,
  worker_hire_cost_seniority INTEGER NOT NULL DEFAULT 500,
  worker_max INTEGER NOT NULL DEFAULT 5,
  worker_default INTEGER NOT NULL DEFAULT 1,
  unknown_food_duration_minutes INTEGER NOT NULL DEFAULT 10,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS farm_workshop_workstations (
  guild_id TEXT NOT NULL,
  station_key TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  icon TEXT NOT NULL DEFAULT '',
  working_icon TEXT NOT NULL DEFAULT '',
  unlock_cost_seniority INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, station_key)
);
CREATE TABLE IF NOT EXISTS farm_workshop_recipes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  recipe_key TEXT NOT NULL,
  station_key TEXT NOT NULL,
  name TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 10,
  ingredients_json TEXT NOT NULL DEFAULT '[]',
  outputs_json TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_farm_workshop_recipes_key ON farm_workshop_recipes(guild_id, recipe_key);
CREATE TABLE IF NOT EXISTS farm_workshop_unlocks (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  station_key TEXT NOT NULL,
  unlocked_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, station_key)
);
CREATE TABLE IF NOT EXISTS farm_workshop_feature_unlocks (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  feature_key TEXT NOT NULL,
  unlocked_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, feature_key)
);
CREATE TABLE IF NOT EXISTS farm_workshop_players (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  worker_count INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS farm_workshop_inventory (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  product_key TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, product_key)
);
CREATE TABLE IF NOT EXISTS farm_workshop_discoveries (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  recipe_id INTEGER NOT NULL,
  discovered_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, recipe_id)
);
CREATE TABLE IF NOT EXISTS farm_workshop_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  station_key TEXT NOT NULL,
  recipe_id INTEGER,
  result_product_key TEXT NOT NULL,
  result_quantity INTEGER NOT NULL DEFAULT 1,
  inputs_json TEXT NOT NULL DEFAULT '[]',
  duration_minutes INTEGER NOT NULL DEFAULT 10,
  started_at INTEGER NOT NULL,
  finish_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  continuous_chain_id INTEGER
);
CREATE INDEX IF NOT EXISTS idx_farm_workshop_jobs_active ON farm_workshop_jobs(guild_id, user_id, status, finish_at);
CREATE TABLE IF NOT EXISTS farm_workshop_continuous_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  station_key TEXT NOT NULL DEFAULT 'brew_barrel',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  stopped_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_farm_workshop_continuous_active_user
  ON farm_workshop_continuous_sessions(guild_id, user_id) WHERE status = 'active';
CREATE TABLE IF NOT EXISTS farm_workshop_continuous_chains (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  slot_no INTEGER NOT NULL,
  recipe_id INTEGER NOT NULL,
  current_job_id INTEGER,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(session_id, slot_no)
);
CREATE INDEX IF NOT EXISTS idx_farm_workshop_continuous_chains_session ON farm_workshop_continuous_chains(session_id, status);
CREATE INDEX IF NOT EXISTS idx_farm_workshop_jobs_continuous_chain ON farm_workshop_jobs(continuous_chain_id, id);
CREATE TABLE IF NOT EXISTS farm_weather_config (
  guild_id TEXT PRIMARY KEY,
  rotation_minutes INTEGER NOT NULL DEFAULT 60,
  weights TEXT NOT NULL DEFAULT '{"sunny":20,"cloudy":20,"light_rain":20,"storm":20,"manure_rain":20}',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS farm_weather_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  event_key TEXT NOT NULL,
  weather TEXT NOT NULL,
  switch_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  attempts INTEGER NOT NULL DEFAULT 0,
  affected_count INTEGER NOT NULL DEFAULT 0,
  plot_ids TEXT NOT NULL DEFAULT '[]',
  last_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT,
  UNIQUE(guild_id, event_key)
);
CREATE TABLE IF NOT EXISTS farm_weather_state (
  guild_id TEXT PRIMARY KEY,
  current_weather TEXT NOT NULL DEFAULT 'cloudy',
  next_switch_at INTEGER NOT NULL DEFAULT 0,
  last_switch_at INTEGER,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
, next_weather TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS forced_titles (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')), pre_equipped INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS gptify_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS interaction_claims (
  interaction_id TEXT PRIMARY KEY,
  kind           TEXT NOT NULL,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS llm_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 0,
  api_key TEXT NOT NULL DEFAULT '',
  base_url TEXT NOT NULL DEFAULT 'https://api.deepseek.com/v1',
  model TEXT NOT NULL DEFAULT 'deepseek-chat',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
, longyu_enabled INTEGER NOT NULL DEFAULT 1, yubagu_enabled INTEGER NOT NULL DEFAULT 1, longyu_prompt TEXT NOT NULL DEFAULT '', yubagu_prompt TEXT NOT NULL DEFAULT '', doubao_enabled INTEGER NOT NULL DEFAULT 1, doubao_prompt TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS message_rewrite_webhooks (
  channel_id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  webhook_id TEXT NOT NULL,
  token TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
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
CREATE TABLE IF NOT EXISTS moderators (
  discord_id TEXT PRIMARY KEY,
  username   TEXT NOT NULL,
  role       TEXT NOT NULL DEFAULT 'moderator' CHECK (role IN ('owner', 'admin', 'moderator')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS phantom_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  disguise_user_id TEXT NOT NULL DEFAULT '',
  disguise_name TEXT NOT NULL DEFAULT '',
  disguise_avatar TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS prop_inventory (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  prop_id INTEGER NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, prop_id)
);
CREATE TABLE IF NOT EXISTS props (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  name TEXT NOT NULL,
  emoji TEXT NOT NULL DEFAULT '',
  effect TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
, effect_type TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS pumpkin_shell_shields (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS qingniao_next_prop_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS punishment_items (id INTEGER PRIMARY KEY AUTOINCREMENT, punishment_id INTEGER NOT NULL, type TEXT NOT NULL CHECK (type IN ('KICK','WARN','MUTE','UNROLE','CUSTOM')), label TEXT, duration INTEGER, unit TEXT CHECK (unit IN ('MINUTE','HOUR','DAY','PERMANENT') OR unit IS NULL), role_id TEXT, grant_role_id TEXT, restore_roles TEXT, added_role TEXT, restored_at TEXT);
CREATE TABLE IF NOT EXISTS punishments (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, user_name TEXT NOT NULL, reason TEXT NOT NULL, moderator_id TEXT NOT NULL, moderator_name TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')), expires_at TEXT, status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ENDED','REVOKED')), ended_by TEXT, ended_by_name TEXT, ended_at TEXT, revoked_by TEXT, revoked_by_name TEXT, revoked_at TEXT, revoked_reason TEXT, evidence_url TEXT);
CREATE TABLE IF NOT EXISTS seniority_accounts (
  guild_id     TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  balance      INTEGER NOT NULL DEFAULT 0,
  total_earned INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now')), first_checkin_claimed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS seniority_activities (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id                TEXT NOT NULL,
  mode                    TEXT NOT NULL DEFAULT 'BLACKEST',
  title                   TEXT NOT NULL DEFAULT '',
  target_role_id          TEXT NOT NULL,
  reward_role_id          TEXT NOT NULL,
  reward_duration_minutes INTEGER,
  start_at                INTEGER NOT NULL,
  end_at                  INTEGER NOT NULL,
  status                  TEXT NOT NULL DEFAULT 'ACTIVE',
  winner_user_id          TEXT,
  winner_minutes          INTEGER,
  settled_at              TEXT,
  created_at              TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS seniority_activity_entries (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id      TEXT NOT NULL,
  activity_id   INTEGER NOT NULL,
  user_id       TEXT NOT NULL,
  total_minutes INTEGER NOT NULL DEFAULT 0,
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (activity_id, user_id)
);
CREATE TABLE IF NOT EXISTS seniority_checkin (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id     TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  checkin_date TEXT NOT NULL,
  amount       INTEGER NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (guild_id, user_id, checkin_date)
);
CREATE TABLE IF NOT EXISTS seniority_config (
  guild_id             TEXT PRIMARY KEY,
  permission_role_id   TEXT,
  checkin_amount       INTEGER NOT NULL DEFAULT 1,
  timezone             TEXT NOT NULL DEFAULT 'Asia/Shanghai',
  lottery_cost         INTEGER NOT NULL DEFAULT 2,
  announce_channel_id  TEXT,
  updated_at           TEXT NOT NULL DEFAULT (datetime('now'))
, test_mode INTEGER NOT NULL DEFAULT 0, first_checkin_reward INTEGER NOT NULL DEFAULT 0, activity_checkin_reward INTEGER NOT NULL DEFAULT 0, activity_name TEXT NOT NULL DEFAULT '', activity_blessing TEXT NOT NULL DEFAULT '', activity_start INTEGER, activity_end INTEGER, notice_announcement TEXT NOT NULL DEFAULT '', wardrobe_priv_role_id TEXT NOT NULL DEFAULT '', wardrobe_free_role_ids TEXT NOT NULL DEFAULT '', seniority_access TEXT NOT NULL DEFAULT 'OWNER', red_packet_enabled INTEGER NOT NULL DEFAULT 1, red_packet_daily_limit INTEGER NOT NULL DEFAULT 3, red_packet_max_count INTEGER NOT NULL DEFAULT 99, red_packet_max_amount INTEGER NOT NULL DEFAULT 1000, red_packet_default_remarks TEXT NOT NULL DEFAULT '来取我资历|是兄弟就来领我', red_packet_lucky_role_id TEXT NOT NULL DEFAULT '', red_packet_lucky_duration_minutes INTEGER NOT NULL DEFAULT 0, rp_jishi_role_id TEXT NOT NULL DEFAULT '', rp_jishi_duration_minutes INTEGER NOT NULL DEFAULT 0, rp_jishi_reward REAL NOT NULL DEFAULT 0.5, red_packet_fee_threshold INTEGER NOT NULL DEFAULT 0, red_packet_fee_percent INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS seniority_grants (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id         TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  role_id          TEXT NOT NULL,
  source           TEXT NOT NULL,
  duration_minutes INTEGER,
  expires_at       TEXT,
  status           TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS seniority_heat_pushes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id     TEXT NOT NULL,
  day          TEXT NOT NULL,
  period       TEXT NOT NULL DEFAULT 'day',
  manual       INTEGER NOT NULL DEFAULT 0,
  requested_by TEXT NOT NULL DEFAULT '',
  entries      TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'PENDING',
  awarded      INTEGER NOT NULL DEFAULT 0,
  decided_by   TEXT NOT NULL DEFAULT '',
  decided_at   TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS seniority_income_cards (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id          TEXT NOT NULL,
  user_id           TEXT NOT NULL,
  item_id           INTEGER NOT NULL,
  item_name         TEXT NOT NULL,
  daily_income      INTEGER NOT NULL,
  settle_text       TEXT NOT NULL DEFAULT '',
  start_date        TEXT NOT NULL,
  end_date          TEXT,
  last_settled_date TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS seniority_ledger (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id      TEXT NOT NULL,
  user_id       TEXT NOT NULL,
  delta         INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  reason        TEXT NOT NULL,
  ref_type      TEXT,
  ref_id        TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS "seniority_lottery_prizes" (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id         TEXT NOT NULL,
  name             TEXT NOT NULL,
  role_id          TEXT,
  weight           INTEGER NOT NULL DEFAULT 1,
  duration_minutes INTEGER,
  announce         INTEGER NOT NULL DEFAULT 0,
  enabled          INTEGER NOT NULL DEFAULT 1,
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
, jishi_amount REAL NOT NULL DEFAULT 0, pool TEXT NOT NULL DEFAULT 'ZILI', prize_type TEXT NOT NULL DEFAULT 'ROLE', prop_id INTEGER NOT NULL DEFAULT 0, prop_quantity INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS seniority_moderator_perms (
  guild_id   TEXT NOT NULL,
  discord_id TEXT NOT NULL,
  perms      TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, discord_id)
);
CREATE TABLE IF NOT EXISTS seniority_pending_grants (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  role_id    TEXT NOT NULL,
  source     TEXT NOT NULL,
  detail     TEXT,
  status     TEXT NOT NULL DEFAULT 'PENDING',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT
);
CREATE TABLE IF NOT EXISTS seniority_red_packet_claims (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  packet_id  INTEGER NOT NULL,
  user_id    TEXT NOT NULL,
  amount     INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (packet_id, user_id)
);
CREATE TABLE IF NOT EXISTS seniority_red_packets (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id         TEXT NOT NULL,
  sender_id        TEXT NOT NULL,
  sender_name      TEXT NOT NULL DEFAULT '',
  remark           TEXT NOT NULL DEFAULT '',
  total_count      INTEGER NOT NULL,
  total_amount     INTEGER NOT NULL,
  remaining_count  INTEGER NOT NULL,
  remaining_amount INTEGER NOT NULL,
  status           TEXT NOT NULL DEFAULT 'OPEN',
  day              TEXT NOT NULL,
  message_id       TEXT,
  channel_id       TEXT,
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
, has_jishi INTEGER NOT NULL DEFAULT 0, jishi_taken_by TEXT, operation_id TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS seniority_redemptions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  item_id    INTEGER NOT NULL,
  cost       INTEGER NOT NULL,
  status     TEXT NOT NULL DEFAULT 'DONE',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
, quantity INTEGER NOT NULL DEFAULT 1, operation_key TEXT);
CREATE TABLE IF NOT EXISTS seniority_shop_items (
  farm_config_version INTEGER NOT NULL DEFAULT 0,
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id         TEXT NOT NULL,
  name             TEXT NOT NULL,
  price            INTEGER NOT NULL,
  role_id          TEXT NOT NULL,
  duration_minutes INTEGER,
  per_user_limit   INTEGER,
  stock            INTEGER,
  announce         INTEGER NOT NULL DEFAULT 0,
  enabled          INTEGER NOT NULL DEFAULT 1,
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
, sort_order INTEGER NOT NULL DEFAULT 0, item_type TEXT NOT NULL DEFAULT 'ROLE', daily_income INTEGER NOT NULL DEFAULT 0, settle_text TEXT NOT NULL DEFAULT '', card_days INTEGER NOT NULL DEFAULT 0, restock_to INTEGER NOT NULL DEFAULT 0, limit_reset_hours INTEGER NOT NULL DEFAULT 0, jishi_price REAL NOT NULL DEFAULT 0, prop_id INTEGER NOT NULL DEFAULT 0, prop_quantity INTEGER NOT NULL DEFAULT 1, shop_key TEXT NOT NULL DEFAULT 'seniority', seed_crop_id INTEGER NOT NULL DEFAULT 0, seed_emoji TEXT NOT NULL DEFAULT '', tool_kind TEXT NOT NULL DEFAULT '', tool_emoji TEXT NOT NULL DEFAULT '', tool_growth_minutes INTEGER NOT NULL DEFAULT 0, tool_yield_pct INTEGER NOT NULL DEFAULT 0, reward_seniority INTEGER NOT NULL DEFAULT 0, red_land_discount_pct INTEGER NOT NULL DEFAULT 0, food_icon TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS seniority_task_awards (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  task_id    INTEGER NOT NULL,
  user_id    TEXT NOT NULL,
  day        TEXT NOT NULL,
  rank       INTEGER,
  thread_id  TEXT,
  reward     INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (task_id, user_id, day)
);
CREATE TABLE IF NOT EXISTS seniority_task_batches (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  day        TEXT NOT NULL,
  period     TEXT NOT NULL DEFAULT 'day',
  count      INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS seniority_tasks (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'DAILY_TOP',
  title      TEXT NOT NULL DEFAULT '',
  top_n      INTEGER NOT NULL DEFAULT 3,
  reward     INTEGER NOT NULL DEFAULT 10,
  enabled    INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS seniority_wardrobe (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id         TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  role_id          TEXT NOT NULL,
  item_name        TEXT NOT NULL DEFAULT '',
  source           TEXT NOT NULL,
  duration_minutes INTEGER,
  expires_at       TEXT,
  status           TEXT NOT NULL DEFAULT 'OWNED',
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_seniority_wardrobe_active_unique ON seniority_wardrobe(guild_id, user_id, role_id) WHERE status IN ('OWNED','EQUIPPED');
CREATE TABLE IF NOT EXISTS stock_bets (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  bettor_id   TEXT NOT NULL,
  target_id   TEXT NOT NULL,
  amount      INTEGER NOT NULL,
  created_seq INTEGER NOT NULL,
  settle_seq  INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT 'OPEN',
  payout      INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  settled_at  TEXT
, symbol TEXT NOT NULL DEFAULT 'MAIN');
CREATE TABLE IF NOT EXISTS stock_chart_snaps (
  guild_id   TEXT    NOT NULL,
  symbol     TEXT    NOT NULL,
  seq        INTEGER NOT NULL,
  prev_value REAL,
  png        BLOB    NOT NULL,
  width      INTEGER NOT NULL DEFAULT 480,
  height     INTEGER NOT NULL DEFAULT 140,
  updated_at TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, symbol)
);
CREATE TABLE IF NOT EXISTS stock_config (
  guild_id    TEXT PRIMARY KEY,
  fee_percent INTEGER NOT NULL DEFAULT 5,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
, short_margin_percent INTEGER NOT NULL DEFAULT 100, short_fee_lt3 INTEGER NOT NULL DEFAULT 10, short_fee_3_10 INTEGER NOT NULL DEFAULT 7, short_fee_gt10 INTEGER NOT NULL DEFAULT 5, bet_settle_moves INTEGER NOT NULL DEFAULT 3, bet_payout_multiplier INTEGER NOT NULL DEFAULT 2, bet_min INTEGER NOT NULL DEFAULT 10, bet_max INTEGER NOT NULL DEFAULT 1000, broadcast_channel_id TEXT NOT NULL DEFAULT '', lev_min REAL NOT NULL DEFAULT 1, lev_max REAL NOT NULL DEFAULT 10, fee_threshold INTEGER NOT NULL DEFAULT 0, main_round_qty_limit INTEGER NOT NULL DEFAULT 5, exposure_cap_main INTEGER NOT NULL DEFAULT 0, exposure_cap_sector INTEGER NOT NULL DEFAULT 0, exposure_cap_ratio INTEGER NOT NULL DEFAULT 0, exposure_float_base INTEGER NOT NULL DEFAULT 0, short_exposure_cap INTEGER NOT NULL DEFAULT 0, sector_round_qty_limit INTEGER NOT NULL DEFAULT 0, stock_tax_config TEXT NOT NULL DEFAULT '', sector_fee_percent INTEGER, sector_fee_threshold INTEGER, fs_person_id TEXT, fs_window_hours REAL NOT NULL DEFAULT 6);
CREATE TABLE IF NOT EXISTS "stock_holdings" (
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  symbol     TEXT NOT NULL DEFAULT 'MAIN',
  quantity   INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')), avg_cost REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, user_id, symbol)
);
CREATE TABLE IF NOT EXISTS stock_news (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'TREND',
  delta      REAL,
  fee_before INTEGER,
  fee_after  INTEGER,
  content    TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS "stock_points" (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  symbol     TEXT NOT NULL DEFAULT 'MAIN',
  seq        INTEGER NOT NULL,
  value      REAL    NOT NULL,
  delta      REAL    NOT NULL DEFAULT 0,
  settlements INTEGER NOT NULL DEFAULT 0,
  settlement_failed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (guild_id, symbol, seq)
);
CREATE TABLE IF NOT EXISTS stock_push_log (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id     TEXT    NOT NULL,
  bucket_start INTEGER NOT NULL,
  at           INTEGER NOT NULL,
  received     INTEGER NOT NULL DEFAULT 0,
  applied      INTEGER NOT NULL DEFAULT 0,
  skipped      INTEGER NOT NULL DEFAULT 0,
  liquidated   INTEGER NOT NULL DEFAULT 0,
  detail       TEXT    NOT NULL DEFAULT '[]',
  created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
, fallback INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS stock_realized (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  symbol     TEXT NOT NULL DEFAULT 'MAIN',
  quantity   INTEGER NOT NULL,
  price      REAL NOT NULL,
  profit     REAL NOT NULL,
  tax        INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS stock_sector_map (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  symbol     TEXT NOT NULL,
  match_type TEXT NOT NULL,
  pattern    TEXT NOT NULL,
  UNIQUE (guild_id, symbol, match_type, pattern)
);
CREATE TABLE IF NOT EXISTS stock_sector_stats (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id     TEXT NOT NULL,
  symbol       TEXT NOT NULL,
  bucket_start INTEGER NOT NULL,
  posts        INTEGER NOT NULL DEFAULT 0,
  replies      INTEGER NOT NULL DEFAULT 0,
  info         REAL NOT NULL DEFAULT 0,
  delta        REAL NOT NULL DEFAULT 0,
  price        REAL NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (guild_id, symbol, bucket_start)
);
CREATE TABLE IF NOT EXISTS stock_sectors (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id       TEXT NOT NULL,
  symbol         TEXT NOT NULL,
  name           TEXT NOT NULL,
  enabled        INTEGER NOT NULL DEFAULT 1,
  base_price     REAL NOT NULL DEFAULT 10,
  factor         REAL NOT NULL DEFAULT 1,
  window_minutes INTEGER NOT NULL DEFAULT 30,
  max_step_pct   REAL NOT NULL DEFAULT 5,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')), round_qty_limit INTEGER NOT NULL DEFAULT 0, exposure_cap INTEGER NOT NULL DEFAULT 0, fee_percent INTEGER, fee_threshold INTEGER, sort_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE (guild_id, symbol)
);
CREATE TABLE IF NOT EXISTS stock_shop_costs (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  item_id  INTEGER NOT NULL,
  symbol   TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS stock_shop_items (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id           TEXT NOT NULL,
  name               TEXT NOT NULL,
  item_type          TEXT NOT NULL DEFAULT 'ROLE',
  role_id            TEXT NOT NULL DEFAULT '',
  duration_minutes   INTEGER,
  jishi_amount       REAL NOT NULL DEFAULT 0,
  per_user_limit     INTEGER,
  limit_reset_hours  INTEGER NOT NULL DEFAULT 0,
  stock              INTEGER,
  announce           INTEGER NOT NULL DEFAULT 1,
  enabled            INTEGER NOT NULL DEFAULT 1,
  sort_order         INTEGER NOT NULL DEFAULT 0,
  created_at         TEXT NOT NULL DEFAULT (datetime('now'))
, vip_fee_cut REAL NOT NULL DEFAULT 0, vip_tax_cut REAL NOT NULL DEFAULT 0, vip_short_cap_add REAL NOT NULL DEFAULT 0, vip_duration_hours REAL NOT NULL DEFAULT 0, vip_max_uses INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS stock_shop_purchases (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  item_id     INTEGER NOT NULL,
  cost_detail TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'DONE',
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS stock_shorts (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id         TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  quantity         INTEGER NOT NULL,
  open_price       REAL NOT NULL,
  margin_remaining REAL NOT NULL,
  status           TEXT NOT NULL DEFAULT 'OPEN',
  opened_at        TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at        TEXT
, leverage REAL NOT NULL DEFAULT 1, symbol TEXT NOT NULL DEFAULT 'MAIN', liq_price REAL);
CREATE TABLE IF NOT EXISTS stock_trade_quota (
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  symbol     TEXT NOT NULL DEFAULT 'MAIN',
  seq        INTEGER NOT NULL,
  used       INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, symbol, seq)
);
CREATE TABLE IF NOT EXISTS stock_trade_rate (
  interaction_id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS stock_vip_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  item_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  fee_cut REAL NOT NULL DEFAULT 0,
  tax_cut REAL NOT NULL DEFAULT 0,
  short_cap_add REAL NOT NULL DEFAULT 0,
  expires_at TEXT,
  uses_left INTEGER,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS usage_daily (
  guild_id      TEXT NOT NULL,
  day           TEXT NOT NULL,
  rows_read     INTEGER NOT NULL DEFAULT 0,
  rows_written  INTEGER NOT NULL DEFAULT 0,
  queries       INTEGER NOT NULL DEFAULT 0,
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, day)
);
CREATE TABLE IF NOT EXISTS users (
  discord_id    TEXT PRIMARY KEY,
  username      TEXT NOT NULL,
  global_name   TEXT,
  avatar_hash   TEXT,
  first_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS farm_user_preferences (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  box_plant_select INTEGER NOT NULL DEFAULT 1,
  dark_mode INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')), box_harvest_select INTEGER NOT NULL DEFAULT 1, box_clear_select INTEGER NOT NULL DEFAULT 1, box_compost_select INTEGER NOT NULL DEFAULT 1, box_fertilize_select INTEGER NOT NULL DEFAULT 1, gigantamax_enabled INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS farm_prop_crop_config (
  guild_id TEXT NOT NULL,
  crop_id INTEGER NOT NULL,
  prop_id INTEGER NOT NULL,
  mutation_pct REAL NOT NULL DEFAULT 0,
  trigger_type TEXT NOT NULL DEFAULT '',
  trigger_value TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, crop_id)
);
CREATE TABLE IF NOT EXISTS farm_tax_config (
  guild_id TEXT PRIMARY KEY,
  config_json TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS farm_tax_income (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  operation_key TEXT NOT NULL DEFAULT '',
  gross_income INTEGER NOT NULL DEFAULT 0,
  tax INTEGER NOT NULL DEFAULT 0,
  net_income INTEGER NOT NULL DEFAULT 0,
  rate INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS farm_vat_config (
  guild_id TEXT PRIMARY KEY,
  config_json TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS farm_vat_income (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  operation_key TEXT NOT NULL DEFAULT '',
  gross_income INTEGER NOT NULL DEFAULT 0,
  tax INTEGER NOT NULL DEFAULT 0,
  net_income INTEGER NOT NULL DEFAULT 0,
  rate INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS rotten_tomato_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  effect_type TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS ice_watermelon_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_activities_due ON seniority_activities(status, end_at);
CREATE INDEX IF NOT EXISTS idx_activity_entries ON seniority_activity_entries(activity_id, total_minutes DESC);
CREATE INDEX IF NOT EXISTS idx_appeals_appellant ON appeals(appellant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_appeals_status ON appeals(status, closes_at);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chicken_shit_amount ON chicken_shit (guild_id, amount DESC);
CREATE INDEX IF NOT EXISTS idx_chicken_shit_ledger_user ON chicken_shit_ledger (guild_id, user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_farm_daily_land_grants_date
  ON farm_daily_land_grants(guild_id, grant_date, delivered);
CREATE INDEX IF NOT EXISTS idx_farm_offline_sessions_user ON farm_offline_sessions (guild_id, user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_farm_plots_user ON farm_plots(guild_id, user_id);
CREATE INDEX IF NOT EXISTS idx_farm_shop_costs_item ON farm_shop_costs(guild_id, item_id);
CREATE INDEX IF NOT EXISTS idx_farm_tax_income_user_time ON farm_tax_income(guild_id, user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_farm_visits_visitor ON farm_visits (guild_id, visitor_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_farm_revenge_credits_available ON farm_revenge_credits (guild_id, owner_id, thief_id, consumed_at, source_at, id);
CREATE INDEX IF NOT EXISTS idx_farm_weather_events_status
  ON farm_weather_events(guild_id, status, id);
CREATE INDEX IF NOT EXISTS idx_heat_pushes_status ON seniority_heat_pushes(guild_id, status, id DESC);
CREATE INDEX IF NOT EXISTS idx_income_cards_user ON seniority_income_cards(guild_id, user_id, status, id);
CREATE INDEX IF NOT EXISTS idx_interaction_claims_time ON interaction_claims (created_at);
CREATE INDEX IF NOT EXISTS idx_items_punishment ON punishment_items(punishment_id);
CREATE INDEX IF NOT EXISTS idx_punishments_created ON punishments(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_punishments_status ON punishments(status);
CREATE INDEX IF NOT EXISTS idx_punishments_status_expires ON punishments(status, expires_at);
CREATE INDEX IF NOT EXISTS idx_punishments_user ON punishments(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rp_claims ON seniority_red_packet_claims(packet_id);
CREATE INDEX IF NOT EXISTS idx_rp_day ON seniority_red_packets(guild_id, sender_id, day);
CREATE UNIQUE INDEX IF NOT EXISTS idx_rp_operation ON seniority_red_packets(operation_id) WHERE operation_id <> '';
CREATE INDEX IF NOT EXISTS idx_chicken_shit_ledger_operation ON chicken_shit_ledger(operation_id) WHERE operation_id <> '';
CREATE INDEX IF NOT EXISTS idx_seniority_grants_due ON seniority_grants(status, expires_at);
CREATE INDEX IF NOT EXISTS idx_seniority_grants_user_role ON seniority_grants(guild_id, user_id, role_id, status);
CREATE INDEX IF NOT EXISTS idx_seniority_ledger_user ON seniority_ledger(guild_id, user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_seniority_lottery_prizes_pool ON seniority_lottery_prizes(guild_id, pool, enabled);
CREATE INDEX IF NOT EXISTS idx_seniority_pending_status ON seniority_pending_grants(guild_id, status, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_seniority_redemptions_opkey
  ON seniority_redemptions(operation_key) WHERE operation_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_seniority_redemptions_user ON seniority_redemptions(guild_id, user_id, item_id);
CREATE INDEX IF NOT EXISTS idx_seniority_shop_items_guild_sort
ON seniority_shop_items(guild_id, sort_order, id);
CREATE INDEX IF NOT EXISTS idx_seniority_shop_items_shop ON seniority_shop_items(guild_id, shop_key, sort_order, id);
CREATE INDEX IF NOT EXISTS idx_stock_bets_bettor ON stock_bets(guild_id, bettor_id, status);
CREATE INDEX IF NOT EXISTS idx_stock_bets_symbol ON stock_bets(guild_id, symbol, status);
CREATE INDEX IF NOT EXISTS idx_stock_bets_target ON stock_bets(guild_id, target_id, status);
CREATE INDEX IF NOT EXISTS idx_stock_news ON stock_news(guild_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_stock_points ON stock_points(guild_id, symbol, seq);
CREATE INDEX IF NOT EXISTS idx_stock_push_log ON stock_push_log (guild_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_stock_realized_user ON stock_realized(guild_id, user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_stock_sector_stats ON stock_sector_stats(guild_id, symbol, bucket_start DESC);
CREATE INDEX IF NOT EXISTS idx_stock_shop_costs_item ON stock_shop_costs (item_id);
CREATE INDEX IF NOT EXISTS idx_stock_shop_purchases_user ON stock_shop_purchases (guild_id, user_id, item_id);
CREATE INDEX IF NOT EXISTS idx_stock_shorts ON stock_shorts(guild_id, user_id, status);
CREATE INDEX IF NOT EXISTS idx_stock_shorts_symbol ON stock_shorts(guild_id, symbol, status);
CREATE INDEX IF NOT EXISTS idx_stock_trade_quota_seq ON stock_trade_quota(guild_id, symbol, seq);
CREATE INDEX IF NOT EXISTS idx_stock_trade_rate_user ON stock_trade_rate(guild_id, user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_stock_vip_cards_user ON stock_vip_cards(guild_id, user_id, status);
CREATE INDEX IF NOT EXISTS idx_task_awards_day ON seniority_task_awards(guild_id, day);
CREATE INDEX IF NOT EXISTS idx_task_batches_day ON seniority_task_batches(guild_id, day);
CREATE INDEX IF NOT EXISTS idx_tasks_guild ON seniority_tasks(guild_id, enabled);
CREATE INDEX IF NOT EXISTS idx_wardrobe_due ON seniority_wardrobe(status, expires_at);
CREATE INDEX IF NOT EXISTS idx_wardrobe_user ON seniority_wardrobe(guild_id, user_id, status, id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_farm_revenge_request ON farm_revenge_credits (claim_key) WHERE substr(claim_key, 1, 11) = 'revenge:v2:';
CREATE INDEX IF NOT EXISTS idx_farm_visits_owner_history ON farm_visits (guild_id, owner_id, updated_at DESC, id DESC);

-- v126：只做事务断言。条件满足时不写行，冲突时命名约束中止整个 D1 batch。
CREATE TABLE IF NOT EXISTS settlement_guard (
  conflict INTEGER NOT NULL,
  CONSTRAINT fs_settlement_conflict_v1 CHECK (0)
);

-- v160：供销社「食材采购」分类的独立食材背包（可放入工作站，等同作物果实）。
CREATE TABLE IF NOT EXISTS farm_food_inventory (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  item_id INTEGER NOT NULL,
  quality TEXT NOT NULL DEFAULT 'normal',
  quantity INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, item_id, quality)
);
CREATE TABLE IF NOT EXISTS farm_food_effects (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  effect_type TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  multiplier REAL NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS farm_market_listings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  seller_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('seniority','barter')),
  item_kind TEXT NOT NULL,
  item_ref TEXT NOT NULL,
  item_quality TEXT NOT NULL DEFAULT '',
  item_name TEXT NOT NULL,
  item_icon TEXT NOT NULL DEFAULT '',
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  remaining_quantity INTEGER NOT NULL CHECK (remaining_quantity >= 0),
  unit_price INTEGER NOT NULL DEFAULT 0,
  want_kind TEXT NOT NULL DEFAULT '',
  want_ref TEXT NOT NULL DEFAULT '',
  want_quality TEXT NOT NULL DEFAULT '',
  want_name TEXT NOT NULL DEFAULT '',
  want_icon TEXT NOT NULL DEFAULT '',
  want_quantity INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','sold','cancelled','expired')),
  listing_fee INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at INTEGER NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_farm_market_active ON farm_market_listings(guild_id, status, mode, expires_at);
CREATE INDEX IF NOT EXISTS idx_farm_market_seller ON farm_market_listings(guild_id, seller_id, status, id);
CREATE TABLE IF NOT EXISTS farm_market_slogans (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  slogan TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
