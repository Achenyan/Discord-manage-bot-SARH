-- v173：农贸市场玩家宣传语（每人按群一份原文，最多200字符，可为空；前端按安全基础Markdown渲染并转义HTML）
CREATE TABLE IF NOT EXISTS farm_market_slogans (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  slogan TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
