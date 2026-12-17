-- v40：交互幂等（防止 Discord 超时重试导致同一操作被执行两次：重复扣资历、重复建仓）
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v40-interaction-claims.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v40-interaction-claims.sql

CREATE TABLE IF NOT EXISTS interaction_claims (
  interaction_id TEXT PRIMARY KEY,
  kind           TEXT NOT NULL,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_interaction_claims_time ON interaction_claims (created_at);
