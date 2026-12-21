-- v140：口球直接使用效果改为下1次；现存目标剩余次数立即降为1；道具效果文案同步。
UPDATE kouqiu_targets
SET remaining = 1, updated_at = datetime('now')
WHERE remaining > 1;

UPDATE props
SET effect = '使指定的一个群友下1次说话变成「呜呜呜♥」'
WHERE effect_type = 'KOUQIU';
