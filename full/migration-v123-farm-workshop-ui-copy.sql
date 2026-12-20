-- v123：农场作坊 UI 文案清理（删除工作站描述里的「配方要自己试出来。」）
UPDATE farm_workshop_workstations
SET description = TRIM(REPLACE(description, '配方要自己试出来。', ''))
WHERE description LIKE '%配方要自己试出来。%';
