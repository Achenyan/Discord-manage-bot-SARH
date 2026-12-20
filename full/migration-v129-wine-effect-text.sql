-- v129：洗脚用红酒效果文案由“随机截断几个字”改为“胡言乱语”，实际转换算法不变。
UPDATE props
SET effect = '对指定的群友使用，使其下5次说话胡言乱语'
WHERE guild_id = '1512169941921562705' AND effect_type = 'WINE_TRUNCATE';
