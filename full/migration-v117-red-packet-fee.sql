-- v117：红包手续费。红包总金额严格大于门槛时，按总金额乘费率四舍五入收取额外手续费；默认0/0不启用。
ALTER TABLE seniority_config ADD COLUMN red_packet_fee_threshold INTEGER NOT NULL DEFAULT 0;
ALTER TABLE seniority_config ADD COLUMN red_packet_fee_percent INTEGER NOT NULL DEFAULT 0;
