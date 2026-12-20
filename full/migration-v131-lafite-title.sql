-- v131：把1944+82年拉菲注册为固定角色头衔道具（复用屎盆子10分钟强制头衔），作坊领取改道具背包并结转旧库存。
INSERT INTO props (guild_id, name, emoji, effect, effect_type, enabled)
SELECT '1512169941921562705', '1944+82年拉菲', '',
       '对指定的一个群友使用，使其获得<@&1583961249870258307>',
       'LAFITE_TITLE', 1
WHERE NOT EXISTS (
  SELECT 1 FROM props WHERE guild_id = '1512169941921562705' AND effect_type = 'LAFITE_TITLE'
);

UPDATE props
SET name = '1944+82年拉菲',
    effect = '对指定的一个群友使用，使其获得<@&1583961249870258307>',
    enabled = 1
WHERE guild_id = '1512169941921562705' AND effect_type = 'LAFITE_TITLE';

INSERT INTO prop_inventory (guild_id, user_id, prop_id, quantity, updated_at)
SELECT w.guild_id, w.user_id, p.id, w.quantity, datetime('now')
FROM farm_workshop_inventory w
JOIN props p ON p.guild_id = w.guild_id AND p.effect_type = 'LAFITE_TITLE' AND p.enabled = 1
WHERE w.product_key = 'wine_bottle_lafite_1944_82' AND w.quantity > 0
  AND p.id = (
    SELECT MIN(p2.id) FROM props p2
    WHERE p2.guild_id = w.guild_id AND p2.effect_type = 'LAFITE_TITLE' AND p2.enabled = 1
  )
ON CONFLICT(guild_id, user_id, prop_id) DO UPDATE SET
  quantity = prop_inventory.quantity + excluded.quantity,
  updated_at = datetime('now');

DELETE FROM farm_workshop_inventory
WHERE product_key = 'wine_bottle_lafite_1944_82'
  AND EXISTS (
    SELECT 1 FROM props p
    WHERE p.guild_id = farm_workshop_inventory.guild_id
      AND p.effect_type = 'LAFITE_TITLE' AND p.enabled = 1
  );
