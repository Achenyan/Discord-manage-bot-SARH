-- v133：小偷科技树 — 拜访快照最大偷菜额度、最终偷窃收益加成百分比。
ALTER TABLE farm_visits ADD COLUMN max_steal INTEGER;
ALTER TABLE farm_visits ADD COLUMN theft_yield_bonus_pct REAL NOT NULL DEFAULT 0;
