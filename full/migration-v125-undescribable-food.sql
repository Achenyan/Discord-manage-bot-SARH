-- v125：把「不可描述的食物」注册为道具（仅 props 定义，不上商城）。
-- 效果：同烂番茄随机池（当前 6 种，等概率），在单个 batch 中清空目标已有次数效果，
-- 随机赋予一种效果 2 次，并共用 rotten_tomato_targets 溯源。
INSERT INTO props (guild_id, name, emoji, effect, effect_type, enabled)
SELECT '1512169941921562705', '不可描述的食物', '',
       '对指定的一个群友使用，使其获得随机一种次数道具的效果2次（当前效果：xxx）',
       'UNDESCRIBABLE_FOOD', 1
WHERE NOT EXISTS (
  SELECT 1 FROM props
  WHERE guild_id = '1512169941921562705' AND effect_type = 'UNDESCRIBABLE_FOOD'
);

-- 已存在同 effect_type 的旧定义时，统一名称/效果并保持启用。
UPDATE props
SET name = '不可描述的食物', effect = '对指定的一个群友使用，使其获得随机一种次数道具的效果2次（当前效果：xxx）', enabled = 1
WHERE guild_id = '1512169941921562705' AND effect_type = 'UNDESCRIBABLE_FOOD';
