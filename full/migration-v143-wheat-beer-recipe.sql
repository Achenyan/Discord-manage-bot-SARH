-- v143：acy测试服 酿酒桶新增独立配方「小麦酿酒」（可重复执行；无新表/列，schema仍112表）
-- 原料：小麦果实×10；沿用现有酿酒桶命中/隐藏/失败规则；耗时跟随当前葡萄酿酒配置。
-- 命中后产出权重：青鸟啤酒40 / 勇闯地府40 / 夺命大乌苏10 / 不可描述的食物10（合计100）。
-- 三种啤酒领取后进入作坊专用库存，暂不进入道具背包、暂未开放使用效果；现有葡萄酿酒70/20/10保持不变。
INSERT OR IGNORE INTO farm_workshop_recipes (
  guild_id, recipe_key, station_key, name, duration_minutes, ingredients_json, outputs_json, enabled, sort_order, updated_at
)
SELECT
  '1512169941921562705',
  'wheat_beer',
  'brew_barrel',
  '小麦酿酒',
  COALESCE((SELECT duration_minutes FROM farm_workshop_recipes WHERE guild_id = '1512169941921562705' AND recipe_key = 'grape_wine'), 10),
  '[{"cropKey":"wheat","quantity":10}]',
  '[{"productKey":"beer_bottle_qingniao","weight":40},{"productKey":"beer_bottle_yongchuang","weight":40},{"productKey":"beer_bottle_wusu","weight":10},{"productKey":"undescribable_food","weight":10}]',
  1,
  COALESCE((SELECT MAX(sort_order) + 1 FROM farm_workshop_recipes WHERE guild_id = '1512169941921562705' AND station_key = 'brew_barrel'), 1),
  datetime('now')
WHERE NOT EXISTS (
  SELECT 1 FROM farm_workshop_recipes WHERE guild_id = '1512169941921562705' AND recipe_key = 'wheat_beer'
);
