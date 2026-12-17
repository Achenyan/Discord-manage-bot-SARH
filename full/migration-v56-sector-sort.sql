-- 板块股支持拖拽排序：加 sort_order，并按原 id 顺序初始化
ALTER TABLE stock_sectors ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;

UPDATE stock_sectors SET sort_order = id WHERE sort_order IS NULL OR sort_order = 0;
