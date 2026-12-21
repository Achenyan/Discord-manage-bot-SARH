-- v142：道具「南瓜壳」护盾生效（acy 测试服；schema新增1表共112表）
-- 目标下一次受到的其他可用道具效果无效；护盾只存在1层，重复使用南瓜壳只刷新不叠加；攻击者道具照常消耗1个，护盾抵挡1次后消失。
CREATE TABLE IF NOT EXISTS pumpkin_shell_shields (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);

UPDATE props
SET effect = '对指定的一名群友使用，使其下一次受到的其他道具效果无效（仅1层，重复使用只刷新不叠加；被抵挡时攻击者道具照常消耗）'
WHERE guild_id = '1512169941921562705' AND effect_type = 'PUMPKIN_SHELL';
