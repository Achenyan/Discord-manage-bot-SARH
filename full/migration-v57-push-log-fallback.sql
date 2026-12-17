-- 推送日志区分「真实数据推进」与「缺失数据随机兜底」，避免兜底把断流告警掩盖掉
ALTER TABLE stock_push_log ADD COLUMN fallback INTEGER NOT NULL DEFAULT 0;
