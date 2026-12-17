-- FS农场 · 粮食回收可选择资历奖励
-- reward_seniority > 0 表示该粮食回收商品奖励对应数量的资历（不再发身份组）；0 表示维持原身份组奖励
ALTER TABLE seniority_shop_items ADD COLUMN reward_seniority INTEGER NOT NULL DEFAULT 0;
