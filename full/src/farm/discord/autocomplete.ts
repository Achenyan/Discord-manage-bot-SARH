/** FS农场 Discord 交互 · 农场展品与快捷批量交易自动补全。 */
import { FARM_EXHIBIT_CLEAR_VALUE, listExhibitStatues } from '../../farm-exhibit';
import { jsonResp } from '../../interaction-kit';
import { FARM_CROP_NAMES } from '../crop-registry';
import { Env } from '../../types';
export async function handleFarmExhibitAutocomplete(env: Env, interaction: any): Promise<Response> {
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id || '';
  if (!gid || !userId) return jsonResp({ type: 8, data: { choices: [] } });
  try {
    const opts: any[] = interaction.data?.options || [];
    const focused = opts.find((o: any) => o.focused);
    const q = String(focused?.value ?? '').trim().toLowerCase();
    const owned = await listExhibitStatues(env.DB, gid, userId);
    let choices: Array<{ name: string; value: string }> = owned.map((d) => ({ name: `${d.statueName}（拥有×${d.quantity}）`.slice(0, 100), value: d.key }));
    choices.push({ name: '撤下当前展品', value: FARM_EXHIBIT_CLEAR_VALUE });
    if (q) choices = choices.filter((c) => c.name.toLowerCase().includes(q));
    return jsonResp({ type: 8, data: { choices: choices.slice(0, 25) } });
  } catch (e) {
    console.error('[farm-exhibit] autocomplete error', e);
    return jsonResp({ type: 8, data: { choices: [] } });
  }
}

/** /供销社 的「类型」自动补全：根据已选快捷访问动态给出回收类型或种子类型 */
export function handleFarmShopBulkAutocomplete(interaction: any): Response {
  const opts: any[] = Array.isArray(interaction.data?.options) ? interaction.data.options : [];
  const focused = opts.find((o: any) => o?.focused);
  if (!focused || focused.name !== '类型') return jsonResp({ type: 8, data: { choices: [] } });
  const shortcut = String(opts.find((o: any) => o?.name === '快捷访问')?.value ?? '').trim();
  const q = String(focused.value ?? '').trim().toLowerCase();
  const all: string[] = shortcut === '粮食回收' ? ['主粮', '水果', '蔬菜', '展品', '生产制品'] : shortcut === '种子' ? [...FARM_CROP_NAMES] : [];
  const choices = all.filter((s) => !q || s.toLowerCase().includes(q)).slice(0, 25).map((s) => ({ name: s, value: s }));
  return jsonResp({ type: 8, data: { choices } });
}
