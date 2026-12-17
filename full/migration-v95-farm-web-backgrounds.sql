-- v95：网页版农场会自动切换的持久背景（只影响网页显示）
-- '' = 原始默认背景；tomato / watermelon / cabbage = 三种作物背景。
ALTER TABLE farm_players ADD COLUMN background_key TEXT NOT NULL DEFAULT '';
