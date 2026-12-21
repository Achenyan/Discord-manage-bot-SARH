-- v160：供销社新增商品分类「食材采购」——独立食材背包（可放入工作站，等同作物果实）。
CREATE TABLE IF NOT EXISTS farm_food_inventory (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  item_id INTEGER NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, item_id)
);
