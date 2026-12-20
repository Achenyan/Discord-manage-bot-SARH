/** Discord 处罚申诉指令、投票与证据审理（自 interactions.ts 拆出）。 */
import type { Env, PunishmentItem } from '../../types';
import { addAppealVote, deleteAppeal, getAppeal, getOpenAppealForPunishment, getPunishment, hasAppealedThisMonth, insertAppeal, listAppealablePunishments, modDb, setAppealMessage, tallyAppealVotes, type BotConfig } from '../../db';
import { grantAppealRole, revokeAppealRole } from '../../appealrole';
import { storeEvidence } from '../../evidence';
import { API, jsonResp, ephemeral } from '../../interaction-kit';
// ---------- 处罚申诉 ----------
const TYPE_NAME: Record<string, string> = { KICK: '踢出', WARN: '警告', MUTE: '禁言', UNROLE: '拔除身份组', CUSTOM: '自定义' };

function appealComponents(id: number, disabled = false) {
  return [
    {
      type: 1,
      components: [
        { type: 2, style: 3, label: '解除处罚', custom_id: `appeal:release:${id}`, disabled },
        { type: 2, style: 4, label: '罪加一等', custom_id: `appeal:aggravate:${id}`, disabled },
      ],
    },
  ];
}
function appealContent(a: { appellant_id: string; reason: string; evidence_url?: string | null }, origEvidence: string | null) {
  return [
    `处罚申诉：<@${a.appellant_id}> 发起了处罚申诉，这是他的申诉原因：${a.reason}，这是他的申诉证据：${a.evidence_url ? '（见下图）' : '（无）'}`,
    `这是处罚留档原件证据：${origEvidence ? '（见下图）' : '（无）'}`,
    `投票：`,
    `1，解除处罚`,
    `2，罪加一等`,
    `（投票时长：1 天）`,
  ].join('\n');
}

export async function handleAppealAutocomplete(env: Env, interaction: any): Promise<Response> {
  const opts: any[] = interaction.data.options || [];
  const focused = opts.find((o) => o.focused);
  if (!focused || focused.name !== 'record') return jsonResp({ type: 8, data: { choices: [] } });
  const userId = interaction.member?.user?.id || interaction.user?.id;
  const list = await listAppealablePunishments(modDb(env), userId);
  const typed = String(focused.value ?? '').toLowerCase();
  const choices = list
    .filter((p) => !typed || String(p.id).includes(typed) || String(p.reason).toLowerCase().includes(typed))
    .slice(0, 25)
    .map((p) => ({
      name: `#${p.id} ${(p.types || '').split(',').map((t) => TYPE_NAME[t] || t).join('+')} · ${String(p.created_at).slice(0, 10)} · ${String(p.reason).slice(0, 40)}`,
      value: String(p.id),
    }));
  return jsonResp({ type: 8, data: { choices } });
}

export async function handleAppealCommand(env: Env, interaction: any, cfg: BotConfig): Promise<Response> {
  const appealChannel = cfg.appeal_channel_id;
  if (!appealChannel) return jsonResp(ephemeral('管理员尚未在后台「设置」里配置「申诉频道ID」'));
  if (interaction.channel_id !== appealChannel) return jsonResp(ephemeral('请在指定的申诉频道使用 /申诉'));
  if (cfg.appeal_role_id) {
    const rolesArr: string[] = interaction.member?.roles || [];
    if (!rolesArr.includes(cfg.appeal_role_id)) {
      return jsonResp(ephemeral('你当前没有申诉资格（仅处于「警告 / 拔除身份组」处罚中的用户可申诉）'));
    }
  }
  const opts: any[] = interaction.data.options || [];
  const get = (n: string) => opts.find((o) => o.name === n)?.value;
  const recordVal = String(get('record') ?? '').trim();
  const reason = String(get('reason') ?? '').trim();
  const evidenceUrls: string[] = [];
  for (const key of ['evidence', 'evidence2', 'evidence3', 'evidence4', 'evidence5']) {
    const aid = get(key);
    if (aid) {
      const u = interaction.data.resolved?.attachments?.[aid]?.url;
      if (u) evidenceUrls.push(u);
    }
  }
  // 转存证据到 R2（若绑定），保证长期可访问
  for (let i = 0; i < evidenceUrls.length; i++) {
    const stored = await storeEvidence(env, evidenceUrls[i]);
    if (stored) evidenceUrls[i] = stored;
  }
  if (!reason) return jsonResp(ephemeral('请填写申诉原因'));
  const pid = parseInt(recordVal, 10);
  if (!pid) return jsonResp(ephemeral('请选择要申诉的处罚记录'));
  const userId = interaction.member?.user?.id || interaction.user?.id;
  const userName = interaction.member?.user?.global_name || interaction.member?.user?.username || userId;
  const p = await getPunishment(modDb(env), pid);
  if (!p || p.user_id !== userId) return jsonResp(ephemeral('找不到属于你的该处罚记录'));
  if (p.status !== 'ACTIVE') return jsonResp(ephemeral('该处罚不在生效中，无法申诉'));
  if (p.expires_at && Date.parse(p.expires_at.replace(' ', 'T') + 'Z') <= Date.now()) return jsonResp(ephemeral('该处罚已到期，无法申诉'));
  const hasType = (p.items || []).some((i) => i.type === 'WARN' || i.type === 'UNROLE');
  if (!hasType) return jsonResp(ephemeral('仅「警告」或「拔除身份组」处罚可申诉'));
  if (await hasAppealedThisMonth(modDb(env), userId)) return jsonResp(ephemeral('你本月已使用过一次申诉，每月仅一次'));
  if (await getOpenAppealForPunishment(modDb(env), pid)) return jsonResp(ephemeral('该处罚已有进行中的申诉'));

  const appealId = await insertAppeal(modDb(env), {
    punishment_id: pid,
    guild_id: interaction.guild_id ?? env.GUILD_ID ?? null,
    channel_id: interaction.channel_id,
    appellant_id: userId,
    appellant_name: userName,
    reason,
    evidence_url: evidenceUrls[0] ?? null,
    evidence_urls: evidenceUrls,
  });
  if (!appealId) return jsonResp(ephemeral('该处罚已有进行中的申诉，或你本月已申诉过，无法重复发起'));
  const orig = p.evidence_url ?? null;
  const embeds: any[] = evidenceUrls.slice(0, 9).map((u, i) => ({ title: `申诉证据 ${i + 1}`, image: { url: u } }));
  if (orig) embeds.push({ title: '处罚留档原件证据', image: { url: orig } });
  const evidenceLine = evidenceUrls.length ? `（见下图，共 ${evidenceUrls.length} 张）` : '（无）';
  const content = [
    `处罚申诉：<@${userId}> 发起了处罚申诉，这是他的申诉原因：${reason}，这是他的申诉证据：${evidenceLine}`,
    `这是处罚留档原件证据：${orig ? '（见下图）' : '（无）'}`,
    `投票：`,
    `1，解除处罚`,
    `2，罪加一等`,
    `（投票时长：1 天）`,
  ].join('\n');
  const body: any = {
    content,
    embeds,
    components: appealComponents(appealId),
    allowed_mentions: { parse: [], users: [userId] },
  };
  let posted = false;
  try {
    const res = await fetch(`${API}/channels/${interaction.channel_id}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bot ${env.BOT_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      const m = (await res.json()) as { id: string };
      await setAppealMessage(modDb(env), appealId, m.id);
      posted = true;
    } else {
      console.error('[appeal] post message failed', res.status, await res.text().catch(() => ''));
    }
  } catch (e) {
    console.error('[appeal] post message error', e);
  }
  if (!posted) {
    // 发布失败：回滚申诉，不消耗本月额度、不移除资格身份组
    await deleteAppeal(modDb(env), appealId).catch(() => {});
    return jsonResp(ephemeral('申诉公投发布失败，请稍后重试（本次未消耗本月额度）'));
  }
  // 已发起申诉 → 进入本月冷却，移除申诉资格身份组
  await revokeAppealRole(env, cfg, userId);
  return jsonResp(ephemeral(`已发起处罚申诉（#${appealId}），投票为期 1 天。你本月已使用申诉资格。`));
}

export async function handleAppealVote(env: Env, interaction: any): Promise<Response> {
  const m = /^appeal:(release|aggravate):(\d+)$/.exec(interaction.data?.custom_id || '');
  if (!m) return jsonResp(ephemeral('未知操作'));
  const choice = m[1] === 'release' ? 'RELEASE' : 'AGGRAVATE';
  const appealId = parseInt(m[2], 10);
  const userId = interaction.member?.user?.id || interaction.user?.id;
  const a = await getAppeal(modDb(env), appealId);
  if (!a || a.status !== 'OPEN') return jsonResp(ephemeral('该申诉投票已结束'));
  if (userId === a.appellant_id) return jsonResp(ephemeral('被处罚人本人不能参与该申诉投票'));
  if (a.closes_at && Date.parse(a.closes_at.replace(' ', 'T') + 'Z') <= Date.now()) return jsonResp(ephemeral('投票已结束'));
  const ok = await addAppealVote(modDb(env), appealId, userId, choice);
  if (!ok) return jsonResp(ephemeral('你已经投过票了'));
  const t = await tallyAppealVotes(modDb(env), appealId);
  return jsonResp(ephemeral(`投票成功：${choice === 'RELEASE' ? '解除处罚' : '罪加一等'}（当前 解除 ${t.release} ： 罪加一等 ${t.aggravate}）`));
}
