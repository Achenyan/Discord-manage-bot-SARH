-- v126：只做事务断言。条件满足时不写行，冲突时命名约束中止整个 D1 batch。
CREATE TABLE IF NOT EXISTS settlement_guard (
  conflict INTEGER NOT NULL,
  CONSTRAINT fs_settlement_conflict_v1 CHECK (0)
);
