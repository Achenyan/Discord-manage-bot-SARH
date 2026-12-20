ALTER TABLE seniority_shop_items ADD COLUMN farm_config_version INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS idx_farm_revenge_request ON farm_revenge_credits (claim_key) WHERE substr(claim_key, 1, 11) = 'revenge:v2:';
CREATE INDEX IF NOT EXISTS idx_farm_visits_owner_history ON farm_visits (guild_id, owner_id, updated_at DESC, id DESC);
