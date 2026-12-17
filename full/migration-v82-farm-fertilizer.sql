-- FS农场 · 农具：肥料
-- 农场商店 FARM_TOOL 商品：tool_kind（农具种类：FERTILIZER=肥料）、tool_emoji（符号表情）、tool_growth_minutes（生长增快基础分钟）、tool_yield_pct（产量提升百分比，可叠加）
ALTER TABLE seniority_shop_items ADD COLUMN tool_kind TEXT NOT NULL DEFAULT '';
ALTER TABLE seniority_shop_items ADD COLUMN tool_emoji TEXT NOT NULL DEFAULT '';
ALTER TABLE seniority_shop_items ADD COLUMN tool_growth_minutes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE seniority_shop_items ADD COLUMN tool_yield_pct INTEGER NOT NULL DEFAULT 0;

-- 地块肥料状态：每阶段是否已用肥料（bit0 幼苗/bit1 生长/bit2 花期，结果期不可用）；累计产量提升%；生长加速事件 JSON [{at,minutes}]
ALTER TABLE farm_plots ADD COLUMN fert_mask INTEGER NOT NULL DEFAULT 0;
ALTER TABLE farm_plots ADD COLUMN fert_yield_pct INTEGER NOT NULL DEFAULT 0;
ALTER TABLE farm_plots ADD COLUMN fert_boost_events TEXT NOT NULL DEFAULT '[]';

-- 玩家农具/肥料背包（item_id = seniority_shop_items.id，FARM_TOOL 商品）
CREATE TABLE IF NOT EXISTS farm_tool_inventory (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  item_id INTEGER NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, item_id)
);
