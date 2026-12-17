-- 把现有启用的作物种子加入农场商店（供销社）：10 资历、不限库存、不限购、每次购买获得 1 粒
WITH src AS (
  SELECT id, guild_id, name, emoji,
         ROW_NUMBER() OVER (ORDER BY id) AS rn
  FROM farm_crops
  WHERE guild_id = '1512169941921562705' AND enabled = 1
)
INSERT INTO seniority_shop_items (
  guild_id, shop_key, name, price, jishi_price, role_id, duration_minutes,
  per_user_limit, stock, announce, enabled, sort_order, item_type,
  daily_income, settle_text, card_days, restock_to, limit_reset_hours,
  prop_id, prop_quantity, seed_crop_id, seed_emoji
)
SELECT src.guild_id, 'farm', src.name || '种子', 10, 0, '', NULL,
       NULL, NULL, 0, 1,
       (SELECT COALESCE(MAX(sort_order), 0) FROM seniority_shop_items WHERE guild_id = src.guild_id AND shop_key = 'farm') + src.rn,
       'SEED', 0, '', 0, 0, 0, 0, 1, src.id, src.emoji
FROM src
WHERE NOT EXISTS (
  SELECT 1 FROM seniority_shop_items s
  WHERE s.guild_id = src.guild_id AND s.shop_key = 'farm' AND s.item_type = 'SEED' AND s.seed_crop_id = src.id
);
