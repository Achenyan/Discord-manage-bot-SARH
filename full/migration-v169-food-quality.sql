-- v169：可食用食物品质系统：食物背包按（食物+品质）独立堆叠；当前食物效果保存品质换算后的实际倍率；旧库存/旧效果默认还算正常×1
ALTER TABLE farm_food_effects ADD COLUMN multiplier REAL NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS farm_food_inventory_new (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  item_id INTEGER NOT NULL,
  quality TEXT NOT NULL DEFAULT 'normal',
  quantity INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, item_id, quality)
);

INSERT OR IGNORE INTO farm_food_inventory_new (guild_id, user_id, item_id, quality, quantity, updated_at)
SELECT guild_id, user_id, item_id, 'normal', quantity, updated_at FROM farm_food_inventory;

DROP TABLE farm_food_inventory;
ALTER TABLE farm_food_inventory_new RENAME TO farm_food_inventory;
