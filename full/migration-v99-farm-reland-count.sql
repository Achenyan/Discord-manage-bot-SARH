-- v99：更换土地成功次数（终身最多10次）与历史回填
ALTER TABLE farm_players ADD COLUMN reland_count INTEGER NOT NULL DEFAULT 0;

-- 历史成功次数 = FARM_RELAND 扣款流水 - FARM_RELAND_REFUND 失败退款流水。
-- 低于0或超过10的脏数据夹紧到合法范围。
UPDATE farm_players
SET reland_count = MIN(10, MAX(0, COALESCE((
  SELECT SUM(CASE
    WHEN l.ref_type = 'FARM_RELAND' THEN 1
    WHEN l.ref_type = 'FARM_RELAND_REFUND' THEN -1
    ELSE 0
  END)
  FROM seniority_ledger l
  WHERE l.guild_id = farm_players.guild_id AND l.user_id = farm_players.user_id
    AND l.ref_type IN ('FARM_RELAND', 'FARM_RELAND_REFUND')
), 0)));
