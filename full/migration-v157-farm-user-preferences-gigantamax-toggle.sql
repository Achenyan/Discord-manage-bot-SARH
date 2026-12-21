-- v157：FS农场个人设置「启用作物极巨化」开关（每玩家独立，默认开启）
ALTER TABLE farm_user_preferences ADD COLUMN gigantamax_enabled INTEGER NOT NULL DEFAULT 1;
