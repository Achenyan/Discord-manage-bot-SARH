-- 资历商店商品 / 抽奖奖品支持「道具」类别（发放道具到用户背包）
ALTER TABLE seniority_shop_items ADD COLUMN prop_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE seniority_shop_items ADD COLUMN prop_quantity INTEGER NOT NULL DEFAULT 1;

ALTER TABLE seniority_lottery_prizes ADD COLUMN prize_type TEXT NOT NULL DEFAULT 'ROLE';
ALTER TABLE seniority_lottery_prizes ADD COLUMN prop_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE seniority_lottery_prizes ADD COLUMN prop_quantity INTEGER NOT NULL DEFAULT 1;
