-- v97：供销社批量购买/回收。每次成交记录实际数量，旧记录默认1，限购按累计数量统计。
ALTER TABLE seniority_redemptions ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1;
