-- v132：超级偷窃拜访标记（1=消耗10张偷菜券开启；0=普通/复仇等旧拜访）。
ALTER TABLE farm_visits ADD COLUMN used_super_steal INTEGER NOT NULL DEFAULT 0;
