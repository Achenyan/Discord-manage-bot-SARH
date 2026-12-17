-- 屎盆子 / 牛奶碗：记录扣头衔前该角色是否原本就在荣誉柜里穿戴中（1=原本就穿戴，到期保留；0=临时扣上，到期移除并恢复荣誉柜状态）

ALTER TABLE forced_titles ADD COLUMN pre_equipped INTEGER NOT NULL DEFAULT 0;
