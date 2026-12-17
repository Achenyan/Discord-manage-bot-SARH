-- FS农场 · 浇水 / 除草 / 翻地沤肥
-- 地块新增：除草阶段位（weed_mask bit0..2 = 幼苗/生长/花期是否除过草）、浇水时间记录（JSON 数组，下标=阶段，值=浇水时间毫秒）
ALTER TABLE farm_plots ADD COLUMN weed_mask INTEGER NOT NULL DEFAULT 0;
ALTER TABLE farm_plots ADD COLUMN water_times TEXT NOT NULL DEFAULT '[]';

-- 翻地沤肥（每个地块一个状态）：compost=1 表示下一颗作物产量翻倍，直到该作物被采收
CREATE TABLE IF NOT EXISTS farm_plot_buffs (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  slot INTEGER NOT NULL,
  compost INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, slot)
);
