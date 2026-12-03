/** 处罚类型/时长/记录 的中文格式化（共享工具） */
import type { PunishmentItem } from './types';

const TYPE_LABEL: Record<string, string> = {
  KICK: '踢出',
  WARN: '警告',
  MUTE: '禁言',
  UNROLE: '拔除身份组',
  CUSTOM: '自定义',
};
const UNIT_LABEL: Record<string, string> = {
  MINUTE: '分钟',
  HOUR: '小时',
  DAY: '天',
  PERMANENT: '永久',
};

export function typeLabel(itemOrType: PunishmentItem | string): string {
  if (typeof itemOrType === 'object' && itemOrType !== null) {
    if (itemOrType.type === 'CUSTOM' && itemOrType.label) return itemOrType.label;
    return TYPE_LABEL[itemOrType.type] ?? itemOrType.type;
  }
  return TYPE_LABEL[itemOrType] ?? itemOrType;
}

/** 时长文本："7天" / "24小时" / "（永久）" / "" */
export function durationText(i: PunishmentItem): string {
  if (i.unit === 'PERMANENT') return '（永久）';
  if (!i.duration || !i.unit) return '';
  return ` ${i.duration}${UNIT_LABEL[i.unit] ?? i.unit}`;
}

/** 处罚项文本："封禁 7天、禁言 24小时" */
export function itemsText(items: PunishmentItem[]): string {
  return items.map((i) => `${typeLabel(i)}${durationText(i)}`).join('、');
}
