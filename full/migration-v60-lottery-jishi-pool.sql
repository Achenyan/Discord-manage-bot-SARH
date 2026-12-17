-- 抽奖双奖池：seniority_lottery_prizes 增加 pool 字段（ZILI=资历奖池，默认；JISHI=鸡屎奖池）
ALTER TABLE seniority_lottery_prizes ADD COLUMN pool TEXT NOT NULL DEFAULT 'ZILI';

CREATE INDEX IF NOT EXISTS idx_seniority_lottery_prizes_pool ON seniority_lottery_prizes(guild_id, pool, enabled);
