-- v115：复仇拜访按次消耗额度。每条成功偷菜记录给被偷者生成 1 张复仇券；
-- 发起一次复仇拜访消耗 1 张，未消耗券自发生产生后 30 天过期。复仇过程中的偷菜不再生成新券。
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
CREATE INDEX IF NOT EXISTS idx_farm_revenge_credits_available
  ON farm_revenge_credits (guild_id, owner_id, thief_id, consumed_at, source_at, id);

-- 历史补发：只统计最近 30 天的成功偷菜日志（同时兼容正常对象与旧版双编码字符串），
-- 同一受害者/偷菜者组合按偷菜时间从早到晚排序，先扣除最近 30 天已发起的复仇拜访数，剩余记录补为未消耗复仇券。
WITH raw_thefts AS (
  SELECT
    v.guild_id AS guild_id,
    v.owner_id AS owner_id,
    v.visitor_id AS thief_id,
    v.id AS source_visit_id,
    v.updated_at AS updated_at,
    CAST(j.key AS INTEGER) AS entry_idx,
    CAST(json_extract(j.value, '$.at') AS INTEGER) AS raw_at
  FROM farm_visits v
  JOIN json_each(CASE WHEN json_valid(v.steal_log) AND json_type(v.steal_log) = 'array' THEN v.steal_log ELSE '[]' END) j
  WHERE v.visitor_id <> v.owner_id
    AND json_valid(j.value)
    AND json_type(j.value) = 'object'
),
thefts AS (
  SELECT
    guild_id,
    owner_id,
    thief_id,
    source_visit_id,
    entry_idx,
    CASE
      WHEN raw_at IS NOT NULL AND raw_at > 0 THEN raw_at
      ELSE CAST(strftime('%s', updated_at) AS INTEGER) * 1000
    END AS source_at
  FROM raw_thefts
),
recent_thefts AS (
  SELECT * FROM thefts
  WHERE source_at >= CAST(strftime('%s', 'now') AS INTEGER) * 1000 - 30 * 86400000
    AND source_at <= CAST(strftime('%s', 'now') AS INTEGER) * 1000 + 60000
),
used_revenge AS (
  SELECT guild_id, visitor_id AS owner_id, owner_id AS thief_id, COUNT(*) AS used_count
  FROM farm_visits
  WHERE COALESCE(is_revenge, 0) = 1
    AND created_at >= datetime('now', '-30 days')
  GROUP BY guild_id, visitor_id, owner_id
),
ranked AS (
  SELECT
    r.*,
    ROW_NUMBER() OVER (
      PARTITION BY r.guild_id, r.owner_id, r.thief_id
      ORDER BY r.source_at ASC, r.source_visit_id ASC, r.entry_idx ASC
    ) AS rn,
    COALESCE(u.used_count, 0) AS used_count
  FROM recent_thefts r
  LEFT JOIN used_revenge u
    ON u.guild_id = r.guild_id AND u.owner_id = r.owner_id AND u.thief_id = r.thief_id
)
INSERT OR IGNORE INTO farm_revenge_credits
  (guild_id, owner_id, thief_id, source_visit_id, source_at, source_key, claim_key, consumed_at, created_at)
SELECT
  guild_id,
  owner_id,
  thief_id,
  source_visit_id,
  source_at,
  'legacy:' || guild_id || ':' || source_visit_id || ':' || entry_idx,
  CASE WHEN rn <= used_count THEN 'legacy-used' ELSE '' END,
  CASE WHEN rn <= used_count THEN datetime('now') ELSE NULL END,
  datetime('now')
FROM ranked;
