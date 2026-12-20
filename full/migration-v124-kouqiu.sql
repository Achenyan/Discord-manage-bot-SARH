-- v124：口球道具（次数效果表 + 道具定义 + 商城商品，数值同猫娘翻译器）
CREATE TABLE IF NOT EXISTS kouqiu_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);

INSERT INTO props (guild_id, name, emoji, effect, effect_type, enabled)
SELECT '1512169941921562705', '口球', '<:kouqiu:1583902535469764610>', '使指定的一个群友下5次说话都变成「呜呜呜♥」', 'KOUQIU', 1
WHERE NOT EXISTS (
  SELECT 1 FROM props WHERE guild_id = '1512169941921562705' AND effect_type = 'KOUQIU'
);

INSERT INTO seniority_shop_items (
  guild_id, name, price, role_id, duration_minutes, per_user_limit, stock, announce, enabled,
  sort_order, item_type, daily_income, settle_text, card_days, restock_to, limit_reset_hours,
  jishi_price, prop_id, prop_quantity, shop_key, seed_crop_id, seed_emoji, tool_kind, tool_emoji,
  tool_growth_minutes, tool_yield_pct, reward_seniority, farm_config_version
)
SELECT p.guild_id, '口球<:kouqiu:1583902535469764610>', 10, '', NULL, 5, NULL, 0, 1,
  (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM seniority_shop_items WHERE guild_id = p.guild_id AND shop_key = 'seniority'),
  'PROP', 0, '', 0, 0, 24, 0, p.id, 1, 'seniority', 0, '', '', '', 0, 0, 0, 0
FROM props p
WHERE p.guild_id = '1512169941921562705' AND p.effect_type = 'KOUQIU'
  AND NOT EXISTS (
    SELECT 1 FROM seniority_shop_items s
    WHERE s.guild_id = p.guild_id AND s.shop_key = 'seniority' AND s.item_type = 'PROP' AND s.prop_id = p.id
  )
LIMIT 1;

-- 已执行过早期 v124 的库也补上 App emoji（应用 ID 1538584021234225242 上传所得）
UPDATE props SET emoji = '<:kouqiu:1583902535469764610>'
WHERE guild_id = '1512169941921562705' AND effect_type = 'KOUQIU';
UPDATE seniority_shop_items SET name = '口球<:kouqiu:1583902535469764610>'
WHERE guild_id = '1512169941921562705' AND shop_key = 'seniority' AND item_type = 'PROP'
  AND prop_id = (SELECT id FROM props WHERE guild_id = '1512169941921562705' AND effect_type = 'KOUQIU' LIMIT 1);
