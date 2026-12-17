-- v50：FS 大盘的波动窗口（小时，默认 6）
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v50-fs-window.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v50-fs-window.sql

ALTER TABLE stock_config ADD COLUMN fs_window_hours REAL NOT NULL DEFAULT 6;
