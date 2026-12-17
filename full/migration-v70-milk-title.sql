-- 牛奶碗：与屎盆子同款强制头衔效果（另一套头衔身份组，在设置里配置 milk_title_role_id）

UPDATE props SET effect_type = 'MILKTITLE'
 WHERE effect_type = '' AND name LIKE '%牛奶碗%';
