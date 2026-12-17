-- FS农场 · 作物配置板块（类似道具系统）：作物名称 / 五阶段表情 / 效果说明 / 效果类型 / 启用

CREATE TABLE IF NOT EXISTS farm_crops (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  name TEXT NOT NULL,
  emoji TEXT NOT NULL DEFAULT '',
  emoji_seedling TEXT NOT NULL DEFAULT '',
  emoji_growing TEXT NOT NULL DEFAULT '',
  emoji_flowering TEXT NOT NULL DEFAULT '',
  emoji_fruiting TEXT NOT NULL DEFAULT '',
  effect TEXT NOT NULL DEFAULT '',
  effect_type TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 导入四种作物的种子（按道具的配置模板）：小麦 / 西瓜 / 番茄 / 大白菜
INSERT INTO farm_crops (guild_id, name, emoji, emoji_seedling, emoji_growing, emoji_flowering, emoji_fruiting, effect, effect_type, enabled)
SELECT '1512169941921562705', '小麦', '<:wheat_01_seed:1582585757506478160>', '<:wheat_02_seedling:1582585825193889904>', '<:wheat_03_growing:1582585827660144661>', '<:wheat_04_flowering:1582585829925326980>', '<:wheat_05_fruiting:1582585832315945012>', '', '', 1
 WHERE NOT EXISTS (SELECT 1 FROM farm_crops WHERE guild_id = '1512169941921562705' AND name = '小麦');

INSERT INTO farm_crops (guild_id, name, emoji, emoji_seedling, emoji_growing, emoji_flowering, emoji_fruiting, effect, effect_type, enabled)
SELECT '1512169941921562705', '西瓜', '<:watermelon_01_seed:1582585908362739932>', '<:watermelon_02_seedling:1582585910438924349>', '<:watermelon_03_growing:1582585912502788096>', '<:watermelon_04_flowering:1582585914666778714>', '<:watermelon_05_fruiting:1582585916755812382>', '', '', 1
 WHERE NOT EXISTS (SELECT 1 FROM farm_crops WHERE guild_id = '1512169941921562705' AND name = '西瓜');

INSERT INTO farm_crops (guild_id, name, emoji, emoji_seedling, emoji_growing, emoji_flowering, emoji_fruiting, effect, effect_type, enabled)
SELECT '1512169941921562705', '番茄', '<:tomato_01_seed:1582585982056661002>', '<:tomato_02_seedling:1582585984170594324>', '<:tomato_03_growing:1582585986238644224>', '<:tomato_04_flowering:1582585988482596904>', '<:tomato_05_fruiting:1582585990684348456>', '', '', 1
 WHERE NOT EXISTS (SELECT 1 FROM farm_crops WHERE guild_id = '1512169941921562705' AND name = '番茄');

INSERT INTO farm_crops (guild_id, name, emoji, emoji_seedling, emoji_growing, emoji_flowering, emoji_fruiting, effect, effect_type, enabled)
SELECT '1512169941921562705', '大白菜', '<:cabbage_01_seed:1582586054295425115>', '<:cabbage_02_seedling:1582586057172713512>', '<:cabbage_03_growing:1582586059240251434>', '<:cabbage_04_flowering:1582586069902295130>', '<:cabbage_05_fruiting:1582586072368681030>', '', '', 1
 WHERE NOT EXISTS (SELECT 1 FROM farm_crops WHERE guild_id = '1512169941921562705' AND name = '大白菜');
