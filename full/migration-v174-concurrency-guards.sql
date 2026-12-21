-- v174：并发/回滚保护：股票点记录是否触发结算；荣誉柜同群同人同角色仅允许一个活跃条目（支持原子UPSERT）
ALTER TABLE stock_points ADD COLUMN settlements INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stock_points ADD COLUMN settlement_failed INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS idx_seniority_wardrobe_active_unique ON seniority_wardrobe(guild_id, user_id, role_id) WHERE status IN ('OWNED','EQUIPPED');
