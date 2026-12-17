-- v96：网页端离开土地时留给东道主的拜访留言（仅成功帮忙或偷菜的访客可留，每次拜访一条）
ALTER TABLE farm_visits ADD COLUMN visitor_message TEXT NOT NULL DEFAULT '';
ALTER TABLE farm_visits ADD COLUMN message_notified INTEGER NOT NULL DEFAULT 0;
