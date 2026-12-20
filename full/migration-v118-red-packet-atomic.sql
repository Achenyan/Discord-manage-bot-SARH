ALTER TABLE seniority_red_packets ADD COLUMN operation_id TEXT NOT NULL DEFAULT '';
ALTER TABLE chicken_shit_ledger ADD COLUMN operation_id TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_rp_operation ON seniority_red_packets(operation_id) WHERE operation_id <> '';
CREATE INDEX IF NOT EXISTS idx_chicken_shit_ledger_operation ON chicken_shit_ledger(operation_id) WHERE operation_id <> '';
