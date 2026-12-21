-- v152：精简青鸟啤酒、南瓜壳的道具效果说明（正式+acy；无新表/列，schema仍114表，可重复执行）
-- 仅展示说明变更；实际1层/刷新重置/多目标整次随机/护盾抵挡与消耗等全部逻辑不变。
UPDATE props
SET effect = '对指定的一名群友使用，使其下一次使用的道具变为随机效果'
WHERE guild_id = '1512169941921562705' AND effect_type = 'QINGNIAO_BEER';

UPDATE props
SET effect = '对指定的一名群友使用，使其下一次受到的道具效果无效'
WHERE guild_id = '1512169941921562705' AND effect_type = 'PUMPKIN_SHELL';
