-- v110：其他框选类一键功能的个人开关（每项独立、默认开启；缺省按开启处理）
ALTER TABLE farm_user_preferences ADD COLUMN box_harvest_select INTEGER NOT NULL DEFAULT 1;
ALTER TABLE farm_user_preferences ADD COLUMN box_clear_select INTEGER NOT NULL DEFAULT 1;
ALTER TABLE farm_user_preferences ADD COLUMN box_compost_select INTEGER NOT NULL DEFAULT 1;
ALTER TABLE farm_user_preferences ADD COLUMN box_fertilize_select INTEGER NOT NULL DEFAULT 1;
