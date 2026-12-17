-- 走势图快照：每个标的只保留最新一张（PNG BLOB），查询时直接取图不读点位表
CREATE TABLE IF NOT EXISTS stock_chart_snaps (
  guild_id   TEXT    NOT NULL,
  symbol     TEXT    NOT NULL,
  seq        INTEGER NOT NULL,
  prev_value REAL,
  png        BLOB    NOT NULL,
  width      INTEGER NOT NULL DEFAULT 480,
  height     INTEGER NOT NULL DEFAULT 140,
  updated_at TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, symbol)
);
