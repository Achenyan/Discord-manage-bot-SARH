-- v51：鸡屎相关获取
--  1) 抽奖奖品可配置「抽到给多少斤鸡屎」
--  2) 商店商品可配置「鸡屎价格」（足够时优先扣鸡屎）
--  3) 红包鸡屎位领到的人获得多少斤（默认 0.5）
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v51-jishi-earn.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v51-jishi-earn.sql

ALTER TABLE seniority_lottery_prizes ADD COLUMN jishi_amount REAL NOT NULL DEFAULT 0;
ALTER TABLE seniority_shop_items ADD COLUMN jishi_price REAL NOT NULL DEFAULT 0;
ALTER TABLE seniority_config ADD COLUMN rp_jishi_reward REAL NOT NULL DEFAULT 0.5;
