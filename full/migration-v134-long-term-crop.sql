-- v134：长期作物（番茄首个适配）：作物配置开关 + 地块累计长期收获次数。
ALTER TABLE farm_crops ADD COLUMN long_term INTEGER NOT NULL DEFAULT 0;
ALTER TABLE farm_plots ADD COLUMN long_term_harvest_count INTEGER NOT NULL DEFAULT 0;
UPDATE farm_crops SET long_term = 1 WHERE name = '番茄';
