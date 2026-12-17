-- v49：FS 大盘（重要人物指数）
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v49-fs-index.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v49-fs-index.sql

-- 重要人物 ID（热度机器人推送 people 数组后，按这个 ID 取数；留空 = 取推送里的第一个）
ALTER TABLE stock_config ADD COLUMN fs_person_id TEXT;

-- FS 大盘作为一支特殊板块建好：地平线 30 资历，敏感度 0.05，单次波动上限 5%
INSERT OR IGNORE INTO stock_sectors (guild_id, symbol, name, enabled, base_price, factor, window_minutes, max_step_pct)
VALUES ('1512169941921562705', 'FS', 'FS大盘', 1, 30, 0.05, 30, 5);
