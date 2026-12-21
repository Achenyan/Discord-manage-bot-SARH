-- v139：精简洗脚用红酒道具的效果文案，移除操作细节与示例；实际颠倒/特殊内容保护规则不变。
UPDATE props
SET effect = '使指定的一个群友下5次说话颠倒'
WHERE effect_type = 'TEXT_REVERSE' AND name = '洗脚用红酒';
