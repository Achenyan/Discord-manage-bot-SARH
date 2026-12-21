-- v138：洗脚用红酒改为“说话颠倒”效果；旧胡言乱语实现保留作兼容，但历史存量直接迁移为新效果。
CREATE TABLE IF NOT EXISTS wine_reverse_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);

INSERT INTO wine_reverse_targets (guild_id, user_id, remaining, updated_at)
SELECT guild_id, user_id, remaining, updated_at FROM wine_truncate_targets WHERE remaining > 0
ON CONFLICT(guild_id, user_id) DO UPDATE SET remaining = excluded.remaining, updated_at = excluded.updated_at;

DELETE FROM wine_truncate_targets;

UPDATE rotten_tomato_targets
SET effect_type = 'TEXT_REVERSE', updated_at = datetime('now')
WHERE effect_type = 'WINE_TRUNCATE';

UPDATE props
SET effect_type = 'TEXT_REVERSE',
    effect = '使指定的一个群友下5次说话颠倒（整条消息倒序，Discord标记/URL/代码块等特殊内容保持完整，例：我是小明，我喜欢小红 → 红小欢喜我，明小是我）'
WHERE effect_type = 'WINE_TRUNCATE';
