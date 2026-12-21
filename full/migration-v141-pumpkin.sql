-- v141：新增第7作物南瓜 + 道具化形态南瓜壳（acy 测试服配置，可重复执行）
-- 南瓜：仅蔬菜属性、一次性作物；幼苗45/生长45/花期30分钟；每次收获3个；种子资历20/鸡屎0/不限购。
-- 南瓜壳：南瓜道具化产物，仅持有/接收，暂不开放使用效果；南瓜进入结果期有1%自然概率变异，结果期使用除草剂立即变异（消耗1个）。
-- 该迁移不新增表/列，schema仍111表。

INSERT OR IGNORE INTO farm_crops (
  id, guild_id, name, emoji, emoji_seedling, emoji_growing, emoji_flowering, emoji_fruiting,
  effect, effect_type, enabled, grow_seedling_minutes, grow_growing_minutes, grow_flowering_minutes,
  harvest_amount, attributes, long_term
) VALUES (
  7, '1512169941921562705', '南瓜',
  '<:pumpkin_fruit:1584219353564451039>', '<:pumpkin_fruit:1584219353564451039>', '<:pumpkin_fruit:1584219353564451039>', '<:pumpkin_fruit:1584219353564451039>', '<:pumpkin_fruit:1584219353564451039>',
  '', '', 1, 45, 45, 30, 3, '["vegetable"]', 0
);

INSERT INTO props (guild_id, name, emoji, effect, enabled, effect_type)
SELECT '1512169941921562705', '南瓜壳', '<:pumpkin_fruit:1584219353564451039>', '南瓜的道具化产物，暂未开放使用效果', 1, 'PUMPKIN_SHELL'
WHERE NOT EXISTS (
  SELECT 1 FROM props WHERE guild_id = '1512169941921562705' AND effect_type = 'PUMPKIN_SHELL'
);

INSERT INTO seniority_shop_items (
  guild_id, shop_key, name, price, jishi_price, role_id, duration_minutes, per_user_limit, stock,
  announce, enabled, sort_order, item_type, daily_income, settle_text, card_days, restock_to,
  limit_reset_hours, prop_id, prop_quantity, seed_crop_id, seed_emoji
)
SELECT c.guild_id, 'farm', '南瓜种子', 20, 0, '', NULL, NULL, NULL,
  0, 1, 7, 'SEED', 0, '', 0, 0,
  0, 0, 1, c.id, c.emoji
FROM farm_crops c
WHERE c.guild_id = '1512169941921562705' AND c.name = '南瓜'
  AND NOT EXISTS (
    SELECT 1 FROM seniority_shop_items s
    WHERE s.guild_id = c.guild_id AND s.shop_key = 'farm' AND s.item_type = 'SEED' AND s.seed_crop_id = c.id
  );

INSERT INTO farm_prop_crop_config (guild_id, crop_id, prop_id, mutation_pct, trigger_type, trigger_value, updated_at)
SELECT c.guild_id, c.id, p.id, 1, 'tool', 'herbicide', datetime('now')
FROM farm_crops c
JOIN props p ON p.guild_id = c.guild_id AND p.effect_type = 'PUMPKIN_SHELL'
WHERE c.guild_id = '1512169941921562705' AND c.name = '南瓜'
  AND NOT EXISTS (
    SELECT 1 FROM farm_prop_crop_config m WHERE m.guild_id = c.guild_id AND m.crop_id = c.id
  );

-- 南瓜作物科技树：内置作物树6节点模板（名称/图标/消耗作物均为南瓜，不依赖其他作物布局存在）
INSERT OR IGNORE INTO farm_tech_tree_layouts (guild_id, crop_key, nodes_json, revision, updated_by, updated_at)
VALUES ('1512169941921562705', 'pumpkin', '[{"id":"7f09a0ff-4460-4060-b257-b2f8bf1f6f8a","name":"南瓜 · 种子批发渠道","description":"成为南瓜种植户，解锁种子批发渠道","effectDesc":"使你购买南瓜种子的价格打8折","costs":[{"cropKey":"pumpkin","quantity":50}],"effects":[{"name":"南瓜种子价格","value":80,"unit":"%"}],"prereqIds":[],"icon":"/FSfarm/assets/icons/pumpkin_01_seed.png","size":36,"x":50.1,"y":89},{"id":"54fa4c2b-9ac2-4081-ba6e-777359c99b13","name":"南瓜 · 产量提升指南 Ⅰ","description":"学会南瓜产量提升指南的第一部分","effectDesc":"使你的南瓜产量提升10%","costs":[],"effects":[{"name":"南瓜产量提升","value":10,"unit":"%"}],"prereqIds":["7f09a0ff-4460-4060-b257-b2f8bf1f6f8a"],"icon":"/FSfarm/assets/icons/pumpkin_fruit.png","size":42,"x":35.1,"y":63.2},{"id":"80bd1a97-4c8e-44af-af28-07b238a5e2ba","name":"南瓜 · 生长提升指南 Ⅰ","description":"学会南瓜生长速度提升指南第一部分","effectDesc":"使你的南瓜生长速度提升10%","costs":[],"effects":[{"name":"南瓜生长速度提升","value":10,"unit":"%"}],"prereqIds":["7f09a0ff-4460-4060-b257-b2f8bf1f6f8a"],"icon":"/FSfarm/assets/icons/pumpkin_fruit.png","size":42,"x":54.7,"y":33.6},{"id":"89d7275d-1d4c-4108-9b16-331ea7adf758","name":"南瓜 · 种植指南王之篇","description":"学会南瓜种植指南的王之篇","effectDesc":"使你的南瓜产量/生长速度提升50%\n购买南瓜种子的价格打5折","costs":[],"effects":[{"name":"南瓜生长速度","value":50,"unit":"%"},{"name":"南瓜产量提升","value":50,"unit":"%"},{"name":"南瓜种子价格","value":50,"unit":"%"}],"prereqIds":["e20b0d00-4f3b-46b1-9ce2-cfc6c6fd47de","62566925-ccb6-47d1-814a-05bde4537b72"],"icon":"/FSfarm/assets/icons/pumpkin_fruit.png","size":50,"x":58.8,"y":61},{"id":"e20b0d00-4f3b-46b1-9ce2-cfc6c6fd47de","name":"南瓜 · 生长提升指南 Ⅱ","description":"学会南瓜生长速度提升指南的第二部分","effectDesc":"使你的南瓜生长速度提升30%","costs":[],"effects":[{"name":"南瓜生长速度","value":30,"unit":"%"}],"prereqIds":["80bd1a97-4c8e-44af-af28-07b238a5e2ba"],"icon":"/FSfarm/assets/icons/pumpkin_fruit.png","size":42,"x":73.9,"y":42.6},{"id":"62566925-ccb6-47d1-814a-05bde4537b72","name":"南瓜 · 产量提升指南 Ⅱ","description":"学会南瓜产量提升指南的第二部分","effectDesc":"使你的南瓜产量提升30%","costs":[],"effects":[{"name":"南瓜产量提升","value":30,"unit":"%"}],"prereqIds":["54fa4c2b-9ac2-4081-ba6e-777359c99b13"],"icon":"/FSfarm/assets/icons/pumpkin_fruit.png","size":42,"x":34.9,"y":34.7}]', 1, 'system-pumpkin', datetime('now'));

-- acy测试服 owner 之前已全解锁科技树；新增南瓜树后同步补齐其节点（仅当该测试账户存在）
INSERT OR IGNORE INTO farm_tech_tree_unlocks (guild_id, user_id, crop_key, node_id, unlocked_at)
SELECT l.guild_id, 'acy-owner', 'pumpkin', CAST(json_extract(j.value, '$.id') AS TEXT), datetime('now')
FROM farm_tech_tree_layouts l, json_each(l.nodes_json) AS j
WHERE l.guild_id = '1512169941921562705' AND l.crop_key = 'pumpkin'
  AND json_valid(l.nodes_json) AND TRIM(COALESCE(CAST(json_extract(j.value, '$.id') AS TEXT), '')) <> ''
  AND EXISTS (SELECT 1 FROM farm_players WHERE guild_id = l.guild_id AND user_id = 'acy-owner');
