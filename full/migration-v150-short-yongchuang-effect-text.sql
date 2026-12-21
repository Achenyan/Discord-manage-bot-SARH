-- v150：把勇闯地府道具效果说明精简为短句（正式+acy应用；无新表/列，schema仍114表，可重复执行）
-- 仅修改展示说明；实际讣告模板、病因/死因随机、遗言读取、🙏反应、扣除/退还等逻辑完全不变。
UPDATE props
SET effect = '指定一个群友，使其发一张自己的讣告'
WHERE guild_id = '1512169941921562705' AND effect_type = 'YONGCHUANG_BEER';
