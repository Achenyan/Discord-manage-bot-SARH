-- FS农场 · 干涸新增跨阶段惩罚
-- dry_mask：已处理的“干涸跨入下一阶段”的 bit mask（bit0 幼苗 / bit1 生长 / bit2 花期），每个这样的阶段使最终产量 ×0.8（即 -20%）
-- dry_withered：每次扣 20% 后若按当前最终收成计算 ≤1，则植物枯死（效果类似暴雨摧毁；点击地块清空）
-- 产量倍率复用 farm_plots.weather_harvest_mult（天气与干涸共用最终收成倍率）
ALTER TABLE farm_plots ADD COLUMN dry_mask INTEGER NOT NULL DEFAULT 0;
ALTER TABLE farm_plots ADD COLUMN dry_withered INTEGER NOT NULL DEFAULT 0;
