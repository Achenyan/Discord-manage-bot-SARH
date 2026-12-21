/** /我的道具 命令、页签交互、右键快捷入口与道具效果执行（从 interactions.ts 拆出的独立域模块）。 */
import type { Env } from './types';
import { API, deferComponentTask, deferEphemeralTask, ephemeral, jsonResp } from './interaction-kit';
import { addMemberRole, getMemberRoles } from './discord';
import { getBotConfig } from './db';
import { BADTITLE_MINUTES, addForcedTitle } from './seniority';
import { DUPLICATE_MSG, claimInteraction } from './idempotency';
import { CATGIRL_USES_PER_USE, CLAUDE_USES_PER_USE, DEEPSEEK_USES_PER_USE, DOUBAO_USES_PER_USE, GPTIFY_USES_PER_USE, KOUQIU_USES_PER_USE, WINE_TRUNCATE_USES_PER_USE, TEXT_REVERSE_USES_PER_USE, HUOXINGWEN_USES_PER_USE, WUSU_STUTTER_USES_PER_USE, TAISA_TRANSLATOR_USES_PER_USE, PHANTOM_USES_PER_USE, addUserProp, clearRottenTomatoEffect, grantExclusiveCountEffect, getPropById, grantRandomCountPropEffect, listUserProps } from './props';
import { applyIceWatermelonTimeout } from './prop-effects-runtime';
import { getPropEffectMeta, isUsablePropEffectType, LAFITE_TITLE_ROLE_ID } from './prop-effect-types';
import { FARM_WORKSHOP_PRODUCTION_TAG_NAME, isFarmWorkshopPropEffectType } from './farm/workshop-recipes';
import { applyPumpkinShellShield, consumePumpkinShellShieldForExternal, consumePumpkinShellShieldWithProp, hasPumpkinShellShield } from './props-shield';
import { applyQingniaoBeer, consumeQingniaoForPropUse, grantQingniaoRandomEffect, hasQingniaoNextProp, qingniaoRandomUses, rollQingniaoRandomEffectType } from './props-qingniao';
import { buildObituaryContent, obituaryDate, rollObituary, sendObituaryWebhook } from './props-obituary';
/** /我的道具：分页查看自己持有的道具（每页 10 个，主题色） */
const MY_PROPS_PAGE_SIZE = 10;
const MY_PROPS_THEME_COLOR = 0xd0c782;

/** 右键用户 → 应用 → 使用道具（Discord USER 上下文命令，不能带参数/说明）。 */
export const USE_PROP_CONTEXT_COMMAND = { name: '使用道具', type: 2 } as const;
/** 快捷入口使用字符串下拉菜单，Discord 单个下拉菜单最多 25 个选项。 */
export const PROP_CONTEXT_PAGE_SIZE = 25;

/**
 * 道具效果文案的 Discord 渲染：
 * - 烂番茄把模板中的 xxx 替换成当前实际效果；未指定实际效果（如背包列表）时显示“使用后随机抽取”；
 * - 头衔类道具若文案里还是纯文字 @角色名，换成身份组提及语法（只显示、不 ping）。
 */
function renderPropEffectText(
  text: string,
  effectType: string,
  botCfg: { bad_title_role_id?: string; milk_title_role_id?: string } | null,
  currentEffectLabel = ''
): string {
  let t = String(text || '');
  if (effectType === 'ROTTEN_TOMATO' || effectType === 'UNDESCRIBABLE_FOOD') {
    const current = String(currentEffectLabel || '').trim() || '使用后随机抽取';
    t = t.split('xxx').join(current);
  }
  if (!t || t.includes('<@&')) return t;
  const roleId = String((effectType === 'LAFITE_TITLE' ? LAFITE_TITLE_ROLE_ID : effectType === 'MILKTITLE' ? botCfg?.milk_title_role_id : effectType === 'BADTITLE' ? botCfg?.bad_title_role_id : '') || '').trim();
  if (roleId) t = t.replace(/@([^\s@<>]+?)(?=身份组|身份|$)/, `<@&${roleId}>`);
  return t;
}
export async function buildMyPropsMessage(env: Env, guildId: string, userId: string, page: number): Promise<{ embeds: any[]; components: any[] }> {
  const all = await listUserProps(env.DB, guildId, userId);
  const botCfg = (await getBotConfig(env.DB)) as { bad_title_role_id?: string; milk_title_role_id?: string } | null;
  const totalPages = Math.max(1, Math.ceil(all.length / MY_PROPS_PAGE_SIZE));
  let p = Number.isFinite(page) ? Math.trunc(page) : 0;
  if (p < 0) p = 0;
  if (p > totalPages - 1) p = totalPages - 1;
  const slice = all.slice(p * MY_PROPS_PAGE_SIZE, p * MY_PROPS_PAGE_SIZE + MY_PROPS_PAGE_SIZE);
  const blocks = slice.map((it: any) => {
    const emoji = String(it.emoji || '').trim();
    const head = `${emoji ? emoji + ' ' : ''}**${String(it.name || '')}**`;
    const effect = renderPropEffectText(String(it.effect || '').trim(), String(it.effect_type || ''), botCfg) || '—';
    const tag = isFarmWorkshopPropEffectType(String(it.effect_type || '')) ? `\n标签：${FARM_WORKSHOP_PRODUCTION_TAG_NAME}` : '';
    return `${head}\n数量：${Number(it.quantity || 0)}\n效果：${effect}${tag}`;
  });
  const description = blocks.length ? blocks.join('\n\n') : '暂无道具';
  const embeds = [
    {
      title: '我的道具',
      description: description.slice(0, 4000),
      color: MY_PROPS_THEME_COLOR,
      footer: { text: `第 ${p + 1}/${totalPages} 页 · 道具不会过期，放心屯` },
    },
  ];
  const components: any[] = [
    {
      type: 1,
      components: [
        { type: 2, style: 2, label: '上一页', custom_id: `myprops:${p - 1}`, disabled: p <= 0 },
        { type: 2, style: 2, label: '下一页', custom_id: `myprops:${p + 1}`, disabled: p >= totalPages - 1 },
        { type: 2, style: 4, label: '关闭', custom_id: 'myprops:close' },
      ],
    },
  ];
  return { embeds, components };
}

export async function handleMyPropsButton(env: Env, interaction: any): Promise<Response> {
  const cid = String(interaction.data?.custom_id || '');
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (cid === 'myprops:close') {
    return jsonResp({ type: 7, data: { embeds: [{ description: '已关闭我的道具', color: MY_PROPS_THEME_COLOR }], components: [] } });
  }
  const m = /^myprops:(-?\d+)$/.exec(cid);
  if (!m) return jsonResp(ephemeral('未知操作'));
  if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
  const msg = await buildMyPropsMessage(env, gid, userId, parseInt(m[1], 10));
  // 面板里的效果说明可能含身份组提及：只显示成提及样式，不真的 @ 身份组
  return jsonResp({ type: 7, data: { embeds: msg.embeds, components: msg.components, allowed_mentions: { parse: [] } } });
}

/** /我的道具 的「使用道具」自动补全：只列该用户持有（数量>0）且启用的道具 */
export async function handleMyPropsAutocomplete(env: Env, interaction: any): Promise<Response> {
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id || '';
  if (!gid || !userId) return jsonResp({ type: 8, data: { choices: [] } });
  const opts: any[] = interaction.data?.options || [];
  const focused = opts.find((o: any) => o.focused);
  const q = String(focused?.value ?? '').trim().toLowerCase();
  console.log('[props-autocomplete-debug] cmd=', interaction.data?.name, 'focused=', focused?.name, 'value=', JSON.stringify(focused?.value), 'gid=', gid, 'uid=', userId);
  try {
    const rows = await listUserProps(env.DB, gid, userId);
    // 自动补全的 name 是纯文本，Discord 不会渲染自定义表情标签；这里只显示道具名称
    let choices = rows
      .filter((r) => r.enabled)
      .map((r) => ({ name: String(r.name || '').slice(0, 100), value: String(r.id) }));
    if (q) choices = choices.filter((c) => c.name.toLowerCase().includes(q));
    console.log('[props-autocomplete-debug] rows=', rows.length, 'choices=', JSON.stringify(choices.slice(0, 25)));
    return jsonResp({ type: 8, data: { choices: choices.slice(0, 25) } });
  } catch (e) {
    console.error('[props] autocomplete error', e);
    return jsonResp({ type: 8, data: { choices: [] } });
  }
}

/** 使用一个道具对目标施法。目前只实现了 GPTIFY（GPT翻译器）：目标接下来 10 条发言被改写成 GPT 风格 */
/** 解析「对象」参数：支持 <@id> / <@!id> 提及与纯数字 ID，分隔符为空格 / 逗号 / 顿号 / 换行；去重，最多 20 个 */
function parsePropTargetIds(raw: string): string[] {
  const s = String(raw || '');
  const ids: string[] = [];
  const push = (v: string) => { if (/^\d{5,25}$/.test(v) && !ids.includes(v)) ids.push(v); };
  const re = /<@!?(\d{5,25})>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) push(m[1]);
  const rest = s.replace(/<@!?\d{5,25}>/g, ' ');
  for (const tok of rest.split(/[\s,，、;；]+/)) {
    const t = tok.replace(/^<|>$/g, '');
    if (/^\d{5,25}$/.test(t)) push(t);
  }
  return ids.slice(0, 20);
}

/** 读取成员的显示名与头像（伪装对象用）：优先服务器昵称，其次全局显示名/用户名；头像优先服务器专属头像 */
async function getGuildMemberProfile(botToken: string, guildId: string, userId: string): Promise<{ name: string; avatar: string } | null> {
  try {
    const res = await fetch(`${API}/guilds/${guildId}/members/${userId}`, { headers: { Authorization: `Bot ${botToken}` } });
    if (!res.ok) return null;
    const m: any = await res.json();
    const u = m.user || {};
    const name = String(m.nick || u.global_name || u.username || '').trim() || '成员';
    let avatar = '';
    if (m.avatar) avatar = `https://cdn.discordapp.com/guilds/${guildId}/users/${userId}/avatars/${m.avatar}.png?size=128`;
    else if (u.avatar) avatar = `https://cdn.discordapp.com/avatars/${userId}/${u.avatar}.png?size=128`;
    else {
      let idx = 0;
      try { idx = Number((BigInt(userId) >> 22n) % 6n); } catch { idx = 0; }
      avatar = `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
    }
    return { name, avatar };
  } catch {
    return null;
  }
}

/** 道具实际使用结果；slash 与右键快捷入口共用这一份校验、效果发放、扣减与公开通知逻辑。 */
export interface MyPropUseOutcome {
  content?: string;
  embeds?: any[];
}

/** 幻影坦克：使用时不改消息文字，只把发送者 webhook 名字/头像换成“伪装对象”，并在名字后加（伪装中） */
export async function executeMyProp(
  env: Env,
  gid: string,
  userId: string,
  propRaw: string,
  targetRaw: string,
  noticeChannelId = '',
  disguiseRaw = '',
  options: { reserveOne?: boolean; forbidPhantom?: boolean } = {},
): Promise<MyPropUseOutcome> {
  const propId = Number(String(propRaw || '').trim());
  if (!Number.isInteger(propId) || propId <= 0) return { content: '请从自动补全列表里选择要使用的道具' };
  const prop = await getPropById(env.DB, gid, propId);
  if (!prop || prop.enabled !== 1) return { content: '道具不存在或已停用' };
  const propEffect = String(prop.effect_type || '');
  if (!isUsablePropEffectType(propEffect)) return { content: '这个道具目前没有可用的效果' };
  const isObituaryProp = propEffect === 'YONGCHUANG_BEER' || propEffect === 'ASCENDED_SAKE';
  if (propEffect === 'PUMPKIN_SHELL' || propEffect === 'QINGNIAO_BEER' || isObituaryProp) {
    const shellTargetIds = parsePropTargetIds(targetRaw);
    if (shellTargetIds.length !== 1) return { content: `「${prop.name}」一次只能对指定的一名群友使用，请只填写一个对象。` };
  }
  if (options.forbidPhantom && propEffect === 'PHANTOM') {
    return { content: '幻影坦克不支持右键快捷使用，请使用 /我的道具 并选择伪装对象' };
  }

  const targetIds = parsePropTargetIds(targetRaw);
  if (!targetIds.length) return { content: '请填写要施法的对象：@提及（<@成员ID>）或成员 ID，多个用空格分隔，最多 20 个' };

  // 幻影坦克：伪装对象必填；取该成员的显示名与头像（发消息时使用）
  let disguiseId = '';
  let disguiseName = '';
  let disguiseAvatar = '';
  if (propEffect === 'PHANTOM') {
    disguiseId = String(disguiseRaw || '').replace(/[<@!>]/g, '').trim();
    if (!/^\d{5,25}$/.test(disguiseId)) return { content: '使用「幻影坦克」必须选择「伪装对象」' };
    if (!env.BOT_TOKEN) return { content: 'Bot 未配置，无法读取伪装对象资料' };
    const prof = await getGuildMemberProfile(env.BOT_TOKEN, gid, disguiseId).catch(() => null);
    if (!prof) return { content: '找不到「伪装对象」（必须是本服务器成员）' };
    disguiseName = prof.name;
    disguiseAvatar = prof.avatar;
  }

  // 屎盆子 / 牛奶碗：头衔身份组在后台「设置」里分别配置，没配就直接拒绝（不扣道具）；拉菲固定使用内置头衔ID
  let badTitleRoleId = '';
  let forceBotCfg: { bad_title_role_id?: string; milk_title_role_id?: string } | null = null;
  if (propEffect === 'BADTITLE' || propEffect === 'MILKTITLE' || propEffect === 'LAFITE_TITLE') {
    forceBotCfg = (await getBotConfig(env.DB)) as { bad_title_role_id?: string; milk_title_role_id?: string } | null;
    badTitleRoleId = propEffect === 'LAFITE_TITLE'
      ? LAFITE_TITLE_ROLE_ID
      : String((propEffect === 'MILKTITLE' ? forceBotCfg?.milk_title_role_id : forceBotCfg?.bad_title_role_id) || '').trim();
    if (!/^\d{6,25}$/.test(badTitleRoleId)) return { content: propEffect === 'LAFITE_TITLE' ? '拉菲头衔身份组配置异常' : propEffect === 'MILKTITLE' ? '管理员还没在后台「设置」里配置「牛奶碗头衔身份组」' : '管理员还没在后台「设置」里配置「屎盆子头衔身份组」' };
    if (!env.BOT_TOKEN) return { content: 'Bot 未配置，无法发放头衔' };
  }
  if (propEffect === 'ICE_WATERMELON' && !env.BOT_TOKEN) return { content: 'Bot 未配置，无法禁言' };
  if (isObituaryProp) {
    if (!env.BOT_TOKEN) return { content: '主 Bot 未配置，暂时无法用频道Webhook发送讣告' };
    if (!String(noticeChannelId || '').trim()) return { content: '无法确定当前频道，暂时无法发送讣告' };
  }

  // 当前持有数量（道具按实际生效人数扣）
  const ownedRows = await listUserProps(env.DB, gid, userId);
  const owned = Number(ownedRows.find((r) => r.id === propId)?.quantity ?? 0);
  if (owned <= 0) return { content: `你没有「${prop.name}」了` };
  if (options.reserveOne && targetIds.length!==1) return {content:'快捷使用一次只能对一个目标生效'};
  const targets = targetIds.slice(0, Math.min(targetIds.length, owned));
  const source = {owner:userId,propId};
  // 青鸟啤酒：目标下一次成功发起使用任意可用道具时，整次使用被整体随机化（原效果完全不执行）。
  if (await hasQingniaoNextProp(env.DB, gid, userId)) {
    const validTargets: string[] = [];
    const invalidLines: string[] = [];
    if (env.BOT_TOKEN) {
      for (const targetId of targets) {
        try {
          const roles = await getMemberRoles(env.BOT_TOKEN, gid, targetId);
          if (roles) validTargets.push(targetId);
          else invalidLines.push(`<@${targetId}>：找不到这个成员`);
        } catch (e) {
          console.error('[props] qingniao target verify error', e);
          invalidLines.push(`<@${targetId}>：处理失败`);
        }
      }
    } else validTargets.push(...targets);
    if (validTargets.length) {
      const consumed = await consumeQingniaoForPropUse(env.DB, gid, userId, propId, validTargets.length);
      if (!consumed) return { content: '道具或青鸟啤酒影响状态已变化，本次未使用成功，请刷新背包后重试。' };
      const chosen = rollQingniaoRandomEffectType();
      const chosenMeta = getPropEffectMeta(chosen);
      const chosenLabel = chosenMeta?.label || chosen;
      const chosenUses = qingniaoRandomUses(chosen);
      const okLines: string[] = [];
      const failLines: string[] = [...invalidLines];
      const normalizedIds: string[] = [];
      const qBlockedNoticeLines: string[] = [];
      let appliedCount = 0;
      let qBlockedCount = 0;
      for (const targetId of validTargets) {
        try {
          if (await hasPumpkinShellShield(env.DB, gid, targetId)) {
            const blocked = await consumePumpkinShellShieldForExternal(env.DB, gid, targetId);
            if (blocked) {
              qBlockedCount++;
              failLines.push(`<@${targetId}>：青鸟啤酒本次随机出的「${chosenLabel}」被南瓜壳抵挡，护盾已消耗。`);
              qBlockedNoticeLines.push(`<@${targetId}>，<@${userId}>使用了「${prop.name}」，但被青鸟啤酒影响为「${chosenLabel}」，随后被「南瓜壳」抵挡，效果无效；护盾已消耗。`);
              continue;
            }
          }
          const left = await grantQingniaoRandomEffect(env.DB, gid, targetId, chosen);
          appliedCount++;
          normalizedIds.push(targetId);
          okLines.push(`<@${targetId}>：受到青鸟啤酒影响，「${prop.name}」的原效果被替换为随机效果「${chosenLabel}」（当前剩余 ${left} 次）。`);
        } catch (e) {
          console.error('[props] qingniao random apply target error', targetId, e);
          failLines.push(`<@${targetId}>：随机效果处理失败`);
        }
      }
      const descLines = [
        `青鸟啤酒生效：<@${userId}>本次使用「${prop.name}」被整体随机化，原道具消耗 ${validTargets.length} 个（按本次有效目标数）。整次使用只抽1个随机效果「${chosenLabel}」，对原目标统一生效：实际生效 ${appliedCount} 人${qBlockedCount ? `，被南瓜壳抵挡 ${qBlockedCount} 人` : ''}。`,
        ...okLines,
        ...(failLines.length ? ['未生效：', ...failLines] : []),
        `青鸟啤酒随机池（8种等概率）：GPT翻译器、Claude翻译器、Deepseek翻译器、豆包翻译器、猫娘翻译器、口球、洗脚用红酒、满山红葡萄酒；抽到后按各自默认可生效次数生效（GPT/Claude/Deepseek/豆包/猫娘/红酒/火星文 ${GPTIFY_USES_PER_USE} 次，口球 ${KOUQIU_USES_PER_USE} 次）。`,
      ];
      const qNoticeParts: string[] = [];
      if (normalizedIds.length) qNoticeParts.push(`${normalizedIds.map((id) => `<@${id}>`).join(' ')}，<@${userId}>对你使用了「${prop.name}」，但被青鸟啤酒影响，效果变为「${chosenLabel}」（${chosenUses} 次）。`);
      if (qBlockedNoticeLines.length) qNoticeParts.push(qBlockedNoticeLines.join('\n\n'));
      const noticeChannel = String(noticeChannelId || '').trim();
      if (noticeChannel && env.BOT_TOKEN && qNoticeParts.length) {
        try {
          const nr = await fetch(`${API}/channels/${noticeChannel}/messages`, {
            method: 'POST',
            headers: { Authorization: `Bot ${env.BOT_TOKEN}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ embeds: [{ title: '青鸟啤酒生效 · 道具被随机化', description: qNoticeParts.join('\n\n').slice(0, 4000), color: MY_PROPS_THEME_COLOR, footer: { text: '尽情的享受吧，装兜吧' } }], allowed_mentions: { parse: ['users'] } }),
          });
          if (!nr.ok) console.error('[props] qingniao notice post failed:', nr.status);
        } catch (e) { console.error('[props] qingniao notice post error', e); }
      }
      return { embeds: [{ title: '青鸟啤酒生效 · 道具被随机化', description: descLines.join('\n').slice(0, 4000), color: MY_PROPS_THEME_COLOR }] };
    }
    // 没有任何有效目标：保留青鸟状态与道具，继续走普通流程返回目标错误/数量提示。
  }
  // 外部 Discord 操作无法加入数据库事务，先预占，再退回失败部分。
  const external = ['BADTITLE','MILKTITLE','LAFITE_TITLE','ICE_WATERMELON','YONGCHUANG_BEER','ASCENDED_SAKE'].includes(propEffect);
  if (external) {
    const res = await env.DB.prepare(`UPDATE prop_inventory SET quantity=quantity-?,updated_at=datetime('now')
      WHERE guild_id=? AND user_id=? AND prop_id=? AND quantity>=?`).bind(targets.length,gid,userId,propId,targets.length).run();
    if (!res.meta.changes) return {content:'道具数量已变化，请刷新背包后重试'};
  }

  let successCount = 0;
  let blockedCount = 0;
  const affectedIds: string[] = [];
  const okLines: string[] = [];
  const failLines: string[] = [];
  const rottenNoticeLines: string[] = [];
  const blockedNoticeLines: string[] = [];

  for (const targetId of targets) {
    try {
      // 目标必须是本服务器成员（读不到就跳过，不扣道具）；放在 try 内保证 API 异常时已预占的道具也会退回。
      if (env.BOT_TOKEN) {
        const roles = await getMemberRoles(env.BOT_TOKEN, gid, targetId);
        if (!roles) {
          failLines.push(`<@${targetId}>：找不到这个成员`);
          continue;
        }
      }
      if (propEffect === 'PUMPKIN_SHELL') {
        const applied = await applyPumpkinShellShield(env.DB, gid, userId, propId, targetId);
        if (!applied) { failLines.push(`<@${targetId}>：你的「南瓜壳」数量已变化，请刷新背包后重试`); continue; }
        successCount++;
        affectedIds.push(targetId);
        okLines.push(`<@${targetId}>：南瓜壳生效，获得1层防护（当前仅1层，重复使用只刷新不叠加）；下一次受到其他可用道具效果时无效。`);
        continue;
      }
      // 南瓜壳护盾：南瓜壳本身只刷新护盾；其他任何可用道具效果在产生副作用前先判定/消耗护盾。
      if (await hasPumpkinShellShield(env.DB, gid, targetId)) {
        const blocked = external
          ? await consumePumpkinShellShieldForExternal(env.DB, gid, targetId)
          : await consumePumpkinShellShieldWithProp(env.DB, gid, userId, propId, targetId);
        if (blocked) {
          successCount++;
          blockedCount++;
          okLines.push(`<@${targetId}>：南瓜壳生效，「${prop.name}」的本次效果无效；护盾已消耗，你的道具已消耗1个。`);
          blockedNoticeLines.push(`<@${targetId}>，<@${userId}>对你使用了道具「${prop.name}」，但被「南瓜壳」抵挡，本次效果无效；护盾已消耗，攻击者道具已消耗。`);
          continue;
        }
        if (!external && await hasPumpkinShellShield(env.DB, gid, targetId)) {
          failLines.push(`<@${targetId}>：你的「${prop.name}」数量已变化，本次未生效也未扣道具`);
          continue;
        }
        // 护盾刚好被并发消耗：没有扣本次攻击者道具，继续按无护盾正常结算本次效果。
      }
      if (propEffect === 'QINGNIAO_BEER') {
        const applied = await applyQingniaoBeer(env.DB, gid, userId, propId, targetId);
        if (!applied) { failLines.push(`<@${targetId}>：你的「青鸟啤酒」数量已变化，请刷新背包后重试`); continue; }
        successCount++;
        affectedIds.push(targetId);
        okLines.push(`<@${targetId}>：被青鸟啤酒影响，接下来1次成功发起使用任意可用道具时，整次使用只抽1个随机次数/文字效果并对全部原目标生效（独立状态仅1层，重复使用重置为下1次，不叠加）。`);
        continue;
      }
      if (isObituaryProp) {
        const profile = await getGuildMemberProfile(env.BOT_TOKEN || '', gid, targetId);
        if (!profile) { failLines.push(`<@${targetId}>：找不到这个成员的昵称/头像资料，讣告未发送`); continue; }
        const obituaryChannelId = String(noticeChannelId || '').trim();
        const picked = rollObituary();
        const content = buildObituaryContent(targetId, obituaryDate(), picked.cause, picked.fate);
        const sent = await sendObituaryWebhook(env, gid, obituaryChannelId, targetId, profile, content);
        if (!sent.ok) { failLines.push(`<@${targetId}>：${sent.error || '讣告发送失败'}`); continue; }
        successCount++;
        affectedIds.push(targetId);
        const reactionNote = sent.prayAdded
          ? '主 Bot 已自动给该讣告消息添加🙏（:pray:）反应。'
          : `讣告已发送，但🙏（:pray:）反应添加失败${sent.reactionError ? `（${sent.reactionError}）` : ''}；本次仍视为发送成功并消耗1个。`;
        okLines.push(`<@${targetId}>：已以其昵称/头像成功发送讣告（病因：${picked.cause}；死因：${picked.fate}）。${reactionNote}`);
        continue;
      }
      if (propEffect === 'BADTITLE' || propEffect === 'MILKTITLE' || propEffect === 'LAFITE_TITLE') {
        if (!env.BOT_TOKEN) throw new Error('Bot 未配置');
        const rr = await addMemberRole(env.BOT_TOKEN, gid, targetId, badTitleRoleId).catch(() => ({ ok: false, status: 0 }));
        if (!rr.ok) {
          failLines.push(`<@${targetId}>：发放头衔失败（HTTP ${rr.status}，请检查 Bot 权限与身份组层级）`);
          continue;
        }
        const ft = await addForcedTitle(env, gid, targetId, badTitleRoleId, BADTITLE_MINUTES);
        await clearRottenTomatoEffect(env.DB, gid, targetId);
        successCount++;
        affectedIds.push(targetId);
        okLines.push(`<@${targetId}>：获得头衔 <@&${badTitleRoleId}>，持续 ${BADTITLE_MINUTES} 分钟（${ft.expiresAt} UTC 到期），期间不可脱下`);
      } else if (propEffect === 'CLAUDE') {
        const left = await grantExclusiveCountEffect(env.DB,gid,targetId,'CLAUDE',CLAUDE_USES_PER_USE,source);
        successCount++;
        affectedIds.push(targetId);
        okLines.push(`<@${targetId}>：下 ${CLAUDE_USES_PER_USE} 次命中检测的发言会被替换成「Your account has been suspended」（当前剩余 ${left} 次）`);
      } else if (propEffect === 'DEEPSEEK') {
        const left = await grantExclusiveCountEffect(env.DB,gid,targetId,'DEEPSEEK',DEEPSEEK_USES_PER_USE,source);
        successCount++;
        affectedIds.push(targetId);
        okLines.push(`<@${targetId}>：下 ${DEEPSEEK_USES_PER_USE} 次说话会被改写成 DeepSeek 鱼八股风格（当前剩余 ${left} 次）`);
      } else if (propEffect === 'DOUBAO') {
        const left = await grantExclusiveCountEffect(env.DB,gid,targetId,'DOUBAO',DOUBAO_USES_PER_USE,source);
        successCount++;
        affectedIds.push(targetId);
        okLines.push(`<@${targetId}>：下 ${DOUBAO_USES_PER_USE} 次说话会被改写成豆包腔风格（当前剩余 ${left} 次）`);
      } else if (propEffect === 'CATGIRL') {
        const left = await grantExclusiveCountEffect(env.DB,gid,targetId,'CATGIRL',CATGIRL_USES_PER_USE,source);
        successCount++;
        affectedIds.push(targetId);
        okLines.push(`<@${targetId}>：下 ${CATGIRL_USES_PER_USE} 次说话会被改写成猫娘腔（当前剩余 ${left} 次）`);
      } else if (propEffect === 'KOUQIU') {
        // 口球固定生效下1次：重复使用重置为1，不累加；随机道具仍按自身1次/2次规则。
        const left = await grantExclusiveCountEffect(env.DB,gid,targetId,'KOUQIU',KOUQIU_USES_PER_USE,source,undefined,true);
        successCount++;
        affectedIds.push(targetId);
        okLines.push(`<@${targetId}>：下 ${KOUQIU_USES_PER_USE} 次说话会被改写成「呜呜呜♥」（当前剩余 ${left} 次）`);
      } else if (propEffect === 'TEXT_REVERSE') {
        // 新洗脚用红酒：固定重置为下5次，不累加；仍按次数型效果互斥覆盖。
        const left = await grantExclusiveCountEffect(env.DB,gid,targetId,'TEXT_REVERSE',TEXT_REVERSE_USES_PER_USE,source,undefined,true);
        successCount++;
        affectedIds.push(targetId);
        okLines.push(`<@${targetId}>：下 ${TEXT_REVERSE_USES_PER_USE} 次说话会颠倒（当前剩余 ${left} 次）`);
      } else if (propEffect === 'WINE_TRUNCATE') {
        const left = await grantExclusiveCountEffect(env.DB,gid,targetId,'WINE_TRUNCATE',WINE_TRUNCATE_USES_PER_USE,source);
        successCount++;
        affectedIds.push(targetId);
        okLines.push(`<@${targetId}>：下 ${WINE_TRUNCATE_USES_PER_USE} 次说话会胡言乱语（当前剩余 ${left} 次）`);
      } else if (propEffect === 'HUOXINGWEN') {
        const left = await grantExclusiveCountEffect(env.DB,gid,targetId,'HUOXINGWEN',HUOXINGWEN_USES_PER_USE,source);
        successCount++;
        affectedIds.push(targetId);
        okLines.push(`<@${targetId}>：下 ${HUOXINGWEN_USES_PER_USE} 次说话会变成火星文（当前剩余 ${left} 次）`);
      } else if (propEffect === 'WUSU_STUTTER') {
        const left = await grantExclusiveCountEffect(env.DB,gid,targetId,'WUSU_STUTTER',WUSU_STUTTER_USES_PER_USE,source);
        successCount++;
        affectedIds.push(targetId);
        okLines.push(`<@${targetId}>：下 ${WUSU_STUTTER_USES_PER_USE} 次成功改写的说话会变大舌头（当前剩余 ${left} 次）`);
      } else if (propEffect === 'TAISA_TRANSLATOR') {
        const left = await grantExclusiveCountEffect(env.DB,gid,targetId,'TAISA_TRANSLATOR',TAISA_TRANSLATOR_USES_PER_USE,source);
        successCount++;
        affectedIds.push(targetId);
        okLines.push(`<@${targetId}>：下 ${TAISA_TRANSLATOR_USES_PER_USE} 次说话会被翻译成协和语，像大佐（当前剩余 ${left} 次）`);
      } else if (propEffect === 'PHANTOM') {
        const left = await grantExclusiveCountEffect(env.DB,gid,targetId,'PHANTOM',PHANTOM_USES_PER_USE,source, [disguiseId,disguiseName,disguiseAvatar]);
        successCount++;
        affectedIds.push(targetId);
        okLines.push(`<@${targetId}>：下 ${PHANTOM_USES_PER_USE} 次发言会以「${disguiseName}（伪装中）」的名字和头像发出（当前剩余 ${left} 次）`);
      } else if (propEffect === 'ROTTEN_TOMATO') {
        const grant = await grantRandomCountPropEffect(env.DB,gid,targetId,1,Math.random,source);
        successCount++;
        affectedIds.push(targetId);
        const effectWithResult = renderPropEffectText(String(prop.effect || '').trim(), propEffect, forceBotCfg, grant.label);
        okLines.push(`<@${targetId}>：${effectWithResult}（当前剩余 ${grant.remaining} 次）`);
        rottenNoticeLines.push(`<@${targetId}>，有人对你使用了道具「${prop.name}」\n效果：${effectWithResult}`);
      } else if (propEffect === 'UNDESCRIBABLE_FOOD') {
        const grant = await grantRandomCountPropEffect(env.DB,gid,targetId,2,Math.random,source);
        successCount++;
        affectedIds.push(targetId);
        const effectWithResult = renderPropEffectText(String(prop.effect || '').trim(), propEffect, forceBotCfg, grant.label);
        okLines.push(`<@${targetId}>：${effectWithResult}（当前剩余 ${grant.remaining} 次）`);
        rottenNoticeLines.push(`<@${targetId}>，有人对你使用了道具「${prop.name}」\n效果：${effectWithResult}`);
      } else if (propEffect === 'ICE_WATERMELON') {
        const ice = await applyIceWatermelonTimeout(env, gid, targetId);
        if (!ice.ok) {
          failLines.push(`<@${targetId}>：${ice.message || '禁言失败'}`);
          continue;
        }
        successCount++;
        affectedIds.push(targetId);
        okLines.push(`<@${targetId}>：已禁言 5 秒（冰西瓜累计剩余 ${Math.ceil((ice.remainingMs || 0) / 1000)} 秒，上限 60 秒）`);
      } else {
        const left = await grantExclusiveCountEffect(env.DB,gid,targetId,'GPTIFY',GPTIFY_USES_PER_USE,source);
        successCount++;
        affectedIds.push(targetId);
        okLines.push(`<@${targetId}>：下 ${GPTIFY_USES_PER_USE} 次说话会被改写成 GPT 风格（当前剩余 ${left} 次）`);
      }
    } catch (e) {
      console.error('[props] apply target error', targetId, e);
      failLines.push(`<@${targetId}>：处理失败`);
    }
  }

  if (external && successCount < targets.length) {
    try {
      await addUserProp(env.DB,gid,userId,propId,targets.length-successCount);
    } catch (e) {
      console.error('[props] refund error',e);
      return {content:`已生效 ${successCount} 个，未生效的 ${targets.length-successCount} 个退回失败，请联系管理员核对。`};
    }
  }
  if (!successCount) {
    return { content: [`「${prop.name}」没有对任何目标生效，未扣除道具。`, ...failLines].join('\n').slice(0, 1900) };
  }
  const mine = Math.max(0, owned - successCount);
  const appliedCount = successCount - blockedCount;
  const descLines: string[] = [blockedCount > 0
    ? `已对 ${successCount} 个目标使用「${prop.name}」，消耗 ${successCount} 个；其中 ${blockedCount} 个被「南瓜壳」抵挡，效果无效。`
    : `已对 ${successCount} 个目标使用「${prop.name}」成功，消耗 ${successCount} 个（按实际生效人数计）。`];
  descLines.push(...okLines);
  if (propEffect === 'PUMPKIN_SHELL') descLines.push('对指定的一名群友使用，使其下一次受到的道具效果无效');
  else if (propEffect === 'QINGNIAO_BEER') descLines.push('对指定的一名群友使用，使其下一次使用的道具变为随机效果');
  else if (isObituaryProp) descLines.push('指定一个群友，使其发一张自己的讣告');
  else if (appliedCount > 0 && propEffect === 'CLAUDE') descLines.push('检测规则：发言含简体中文、繁体中文或中文标点（按后台开关与自定义正则；只命中才扣次数）。');
      if (appliedCount > 0 && propEffect === 'ROTTEN_TOMATO') descLines.push('目标身上原有的次数道具效果已被覆盖，随机获得上述效果 1 次；烂番茄效果同时仅存在一个，后续使用其他道具会覆盖。');
      else if (appliedCount > 0 && propEffect === 'UNDESCRIBABLE_FOOD') descLines.push('目标身上原有的次数道具效果已被覆盖，随机获得上述效果 2 次；后续使用其他道具会覆盖。');
      else if (appliedCount > 0 && propEffect === 'ICE_WATERMELON') descLines.push('冰西瓜禁言可叠加，上限 60 秒；目标身上由烂番茄赋予的效果（若有）已被覆盖。');
  else if (appliedCount > 0 && propEffect !== 'CLAUDE' && propEffect !== 'BADTITLE' && propEffect !== 'MILKTITLE' && propEffect !== 'LAFITE_TITLE' && propEffect !== 'PUMPKIN_SHELL' && propEffect !== 'QINGNIAO_BEER' && propEffect !== 'YONGCHUANG_BEER' && propEffect !== 'ASCENDED_SAKE') descLines.push('目标身上之前生效的其他翻译器道具效果已被覆盖。');
  if (failLines.length) descLines.push('未生效（不扣道具）：', ...failLines);
  if (targetIds.length > targets.length) descLines.push(`你的「${prop.name}」只有 ${owned} 个，只对前 ${targets.length} 个对象尝试生效。`);

  descLines.push(`你的「${prop.name}」剩余 ${mine} 个。`);
  const desc = descLines.join('\n');

  // 在发送指令的频道公开发一条红色通知（所有生效目标一起 @，一条 embed）
  const noticeChannel = String(noticeChannelId || '').trim();
  if (noticeChannel && env.BOT_TOKEN) {
    try {
      const effectText = renderPropEffectText(String(prop.effect || '').trim(), propEffect, forceBotCfg) || '—';
      const noticeParts: string[] = [];
      if (affectedIds.length) {
        noticeParts.push((propEffect === 'ROTTEN_TOMATO' || propEffect === 'UNDESCRIBABLE_FOOD') && rottenNoticeLines.length
          ? rottenNoticeLines.join('\n\n')
          : `${affectedIds.map((id) => `<@${id}>`).join(' ')}，有人对你使用了道具「${prop.name}」\n效果：${effectText}`);
      }
      if (blockedNoticeLines.length) noticeParts.push(blockedNoticeLines.join('\n\n'));
      const noticeDescription = noticeParts.join('\n\n');
      const noticeEmbed = {
        title: '有人使用了道具',
        description: noticeDescription.slice(0, 4000),
        color: 0xed4245,
        footer: { text: '尽情的享受吧，装兜吧' },
      };
      const nr = await fetch(`${API}/channels/${noticeChannel}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bot ${env.BOT_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ embeds: [noticeEmbed], allowed_mentions: { parse: ['users'] } }),
      });
      if (!nr.ok) {
        const t = await nr.text().catch(() => '');
        console.error('[props] notice post failed:', nr.status, t.slice(0, 200));
      }
    } catch (e) {
      console.error('[props] notice post error', e);
    }
  }

  return { embeds: [{ title: blockedCount > 0 ? '使用结果' : '使用成功', description: desc.slice(0, 4000), color: MY_PROPS_THEME_COLOR }] };
}

/** 兼容原斜杠命令调用：把共享执行结果封装回 Discord 交互响应。 */
export async function useMyProp(env: Env, gid: string, userId: string, propRaw: string, targetRaw: string, noticeChannelId = '', disguiseRaw = ''): Promise<Response> {
  const outcome = await executeMyProp(env, gid, userId, propRaw, targetRaw, noticeChannelId, disguiseRaw);
  return jsonResp({
    type: 4,
    data: {
      ...outcome,
      flags: 64,
      allowed_mentions: { parse: [] },
    },
  });
}

interface PropContextPanel {
  content: string;
  embeds: any[];
  components: any[];
}

/** 快捷菜单可见道具：自己持有、启用、有可用效果；幻影坦克只能走 /我的道具（需另选伪装对象）。 */
function isContextUsableProp(row: { enabled?: number; effect_type?: string }): boolean {
  const effectType = String(row.effect_type || '').trim().toUpperCase();
  return Number(row.enabled) === 1 && isUsablePropEffectType(effectType) && effectType !== 'PHANTOM';
}

function compactPropDescription(effect: string): string | undefined {
  const text = String(effect || '')
    .replace(/<@&\d+>/g, '身份组')
    .replace(/<a?:[A-Za-z0-9_]+:\d+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text ? text.slice(0, 100) : undefined;
}

/** 构建仅自己可见的右键快捷选择面板（不修改任何数据）。 */
export async function buildUsePropContextPanel(env: Env, gid: string, actorId: string, targetId: string, page = 0): Promise<PropContextPanel> {
  const owned = await listUserProps(env.DB, gid, actorId);
  const usable = owned.filter(isContextUsableProp);
  const totalPages = Math.max(1, Math.ceil(usable.length / PROP_CONTEXT_PAGE_SIZE));
  let p = Number.isFinite(page) ? Math.trunc(page) : 0;
  if (p < 0) p = 0;
  if (p > totalPages - 1) p = totalPages - 1;

  if (!usable.length) {
    return {
      content: '',
      embeds: [
        {
          title: '使用道具',
          description: `目标：<@${targetId}>\n你没有可在此处快捷使用的道具。\n幻影坦克需要另选伪装对象，请使用 /我的道具。`,
          color: MY_PROPS_THEME_COLOR,
        },
      ],
      components: [],
    };
  }

  const slice = usable.slice(p * PROP_CONTEXT_PAGE_SIZE, p * PROP_CONTEXT_PAGE_SIZE + PROP_CONTEXT_PAGE_SIZE);
  const options = slice.map((row) => {
    const name = String(row.name || '道具').trim() || '道具';
    const description = compactPropDescription(String(row.effect || ''));
    return {
      label: `${name} ×${Number(row.quantity || 0)}`.slice(0, 100),
      value: String(row.id),
      ...(description ? { description } : {}),
    };
  });
  const components: any[] = [
    {
      type: 1,
      components: [
        {
          type: 3,
          custom_id: `propctx:pick:${targetId}:${p}`,
          placeholder: '选择要使用的道具（选择后立即生效）',
          min_values: 1,
          max_values: 1,
          options,
        },
      ],
    },
  ];
  if (totalPages > 1) {
    components.push({
      type: 1,
      components: [
        { type: 2, style: 2, label: '上一页', custom_id: `propctx:page:${targetId}:${p - 1}`, disabled: p <= 0 },
        { type: 2, style: 2, label: '下一页', custom_id: `propctx:page:${targetId}:${p + 1}`, disabled: p >= totalPages - 1 },
      ],
    });
  }

  return {
    content: '',
    embeds: [
      {
        title: '使用道具',
        description: `目标：<@${targetId}>\n请选择要对其使用的道具，选中后立即生效并消耗 1 个，无二次确认。\n这里不会列出幻影坦克，需要使用时请走 /我的道具 并选择伪装对象。`,
        color: MY_PROPS_THEME_COLOR,
        footer: { text: `第 ${p + 1}/${totalPages} 页 · 仅列出已持有且已启用的可用道具` },
      },
    ],
    components,
  };
}

/** 右键用户 → 应用 → 使用道具：先返回仅本人可见的道具下拉面板。 */
export async function handleUsePropContextCommand(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const gid = interaction.guild_id || '';
  const actorId = interaction.member?.user?.id || interaction.user?.id || '';
  const targetId = String(interaction.data?.target_id || '').trim();
  if (!gid || !actorId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
  if (!/^\d{5,25}$/.test(targetId)) return jsonResp(ephemeral('无法识别目标用户'));
  return deferEphemeralTask(
    env,
    interaction,
    ctx,
    'props-context-panel',
    () => buildUsePropContextPanel(env, gid, actorId, targetId, 0),
    '道具面板加载失败，请稍后再试',
  );
}

/** 处理快捷面板的翻页按钮与道具下拉选择；选择道具即直接执行，无确认步骤。 */
export async function handleMyPropsContextComponent(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const cid = String(interaction.data?.custom_id || '');
  const matched = /^propctx:(pick|page):(\d{5,25}):(-?\d+)$/.exec(cid);
  if (!matched) return jsonResp(ephemeral('无效的道具操作'));
  const action = matched[1];
  const targetId = matched[2];
  const page = parseInt(matched[3], 10);
  const gid = interaction.guild_id || '';
  const actorId = interaction.member?.user?.id || interaction.user?.id || '';
  if (!gid || !actorId) return jsonResp(ephemeral('无法获取用户或服务器信息'));

  if (action === 'page') {
    return deferComponentTask(
      env,
      interaction,
      ctx,
      'props-context-page',
      () => buildUsePropContextPanel(env, gid, actorId, targetId, page),
      '道具面板加载失败，请稍后再试',
    );
  }

  const propId = String(interaction.data?.values?.[0] ?? '').trim();
  const channelId = String(interaction.channel_id || '');
  return deferComponentTask(
    env,
    interaction,
    ctx,
    'props-context-use',
    async (): Promise<PropContextPanel> => {
      const claimed = await claimInteraction(env, interaction.id, 'props-context-use');
      if (!claimed) return { content: DUPLICATE_MSG, embeds: [], components: [] };
      const outcome = await executeMyProp(env, gid, actorId, propId, targetId, channelId, '', { reserveOne: true, forbidPhantom: true });
      return { content: outcome.content || '', embeds: outcome.embeds || [], components: [] };
    },
    '使用道具失败，请稍后再试',
  );
}
