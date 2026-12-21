/** Bot 身份组配置 API（仅 owner） */
import { getSession, json, jsonError } from '../auth';
import { addAudit, getBotConfig, setBotConfig } from '../db';
import { getLlmConfig, saveLlmConfig, maskLlmKey } from '../llm';
import { getClaudeFilterConfig, saveClaudeFilterConfig, validateCustomRegexes } from '../claude-filter';
import { LONGYU_SYSTEM_PROMPT, YUBAGU_SYSTEM_PROMPT, DOUBAO_SYSTEM_PROMPT } from '../rewriter';
import type { Env } from '../types';

const ROLE_ID_RE = /^\d{6,25}$/;
const LABELS: Record<string, string> = {
  admin_role_id: '管理身份组',
  mod_role_id: '版主身份组',
  unrole_role_id: '要移除的身份组1',
  unrole_role_id2: '要移除的身份组2',
  violator_role_id: '违例者身份组',
  appeal_channel_id: '申诉频道',
  appeal_role_id: '申诉资格身份组',
  archive_channel_id: '留档频道',
  qa_role_id: '答疑区版主身份组',
  stock_close_role_id: '关闭股市身份组',
  bad_title_role_id: '屎盆子头衔身份组',
  milk_title_role_id: '牛奶碗头衔身份组',
};

/** GET /api/settings —— owner 读取配置 */
export async function handleGetSettings(request: Request, env: Env): Promise<Response> {
  const s = await getSession(request, env);
  if (!s.ok) return jsonError(s.reason === 'unauthorized' ? 403 : 401, s.reason === 'unauthorized' ? '无管理权限' : '未登录');
  if (s.moderator.role !== 'owner') return jsonError(403, '仅 owner 可查看配置');
  const bot = await getBotConfig(env.DB);
  const llm = await getLlmConfig(env.DB);
  const claude = await getClaudeFilterConfig(env.DB);
  return json({
    ...bot,
    llm: {
      enabled: llm.enabled,
      api_key_set: !!llm.api_key,
      api_key_hint: maskLlmKey(llm.api_key),
      base_url: llm.base_url,
      model: llm.model,
      longyu_enabled: llm.longyu_enabled,
      yubagu_enabled: llm.yubagu_enabled,
      doubao_enabled: llm.doubao_enabled,
      // 没自定义时返回内置默认提示词，方便后台查看 / 修改
      longyu_prompt: llm.longyu_prompt || LONGYU_SYSTEM_PROMPT,
      yubagu_prompt: llm.yubagu_prompt || YUBAGU_SYSTEM_PROMPT,
      doubao_prompt: llm.doubao_prompt || DOUBAO_SYSTEM_PROMPT,
    },
    claude: {
      simp: claude.simp,
      trad: claude.trad,
      punct: claude.punct,
      regex: claude.regex,
    },
  });
}

/** PUT /api/settings —— owner 保存配置 */
export async function handleSaveSettings(request: Request, env: Env): Promise<Response> {
  const s = await getSession(request, env);
  if (!s.ok) return jsonError(s.reason === 'unauthorized' ? 403 : 401, s.reason === 'unauthorized' ? '无管理权限' : '未登录');
  if (s.moderator.role !== 'owner') return jsonError(403, '仅 owner 可修改配置');
  const mod = s.moderator;

  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }

  const cfg: { admin_role_id?: string; mod_role_id?: string; unrole_role_id?: string; unrole_role_id2?: string; violator_role_id?: string; appeal_channel_id?: string; appeal_role_id?: string; archive_channel_id?: string; qa_role_id?: string; stock_close_role_id?: string; stock_trade_rate_window?: string; stock_trade_rate_limit?: string; bad_title_role_id?: string; milk_title_role_id?: string } = {};
  const roleKeysPresent = Object.keys(LABELS).filter((k) => k in b);
  for (const key of roleKeysPresent) {
    const v = String(b[key] ?? '').trim();
    if (v && !ROLE_ID_RE.test(v)) return jsonError(400, `${LABELS[key]} ID 格式不正确（应为数字 ID）`);
    cfg[key as keyof typeof cfg] = v;
  }

  // 建仓 / 结算限速带：时段（分钟）与次数
  const winRaw = String(b.stock_trade_rate_window ?? '').trim();
  const limRaw = String(b.stock_trade_rate_limit ?? '').trim();
  if (winRaw !== '') {
    const w = Number(winRaw);
    if (!Number.isInteger(w) || w < 1 || w > 1440) return jsonError(400, '限速时段须为 1-1440 的整数分钟');
    cfg.stock_trade_rate_window = String(w);
  }
  if (limRaw !== '') {
    const l = Number(limRaw);
    if (!Number.isInteger(l) || l < 0 || l > 100000) return jsonError(400, '限速次数须为 0-100000 的整数（0 = 关闭限速）');
    cfg.stock_trade_rate_limit = String(l);
  }

  // 预校验所有会在后续返回 400 的配置，确保任何 400 都发生在第一次写库之前。
  if (['llm_longyu_prompt', 'llm_yubagu_prompt', 'llm_doubao_prompt', 'llm_base_url'].some((k) => k in b)) {
    for (const [key, label] of [['llm_longyu_prompt', '龙语提示词'], ['llm_yubagu_prompt', '鱼八股提示词'], ['llm_doubao_prompt', '豆包腔提示词']] as const) {
      if (!(key in b)) continue;
      const text = String(b[key] ?? '').replace(/\r\n?/g, '\n');
      if (text.length > 20000) return jsonError(400, `${label}过长（最多 20000 字符）`);
      if (!text.trim()) return jsonError(400, `${label}不能为空；要改回默认请重新填写默认提示词`);
    }
    if ('llm_base_url' in b) {
      const u = String(b.llm_base_url ?? '').trim() || 'https://api.deepseek.com/v1';
      if (!/^https?:\/\//i.test(u)) return jsonError(400, 'API Base URL 须以 http:// 或 https:// 开头');
    }
  }
  if ('claude_regex' in b) {
    const err = validateCustomRegexes(String(b.claude_regex ?? '').replace(/\r\n?/g, '\n'));
    if (err) return jsonError(400, err);
  }

  if (Object.keys(cfg).length) await setBotConfig(env.DB, cfg);
  if (cfg.stock_trade_rate_window !== undefined || cfg.stock_trade_rate_limit !== undefined) {
    await addAudit(env.DB, {
      actor_id: mod.discord_id,
      actor_name: mod.username,
      action: 'SETTINGS_TRADE_RATE',
      detail: `建仓/结算限速带：时段=${cfg.stock_trade_rate_window ?? '不变'} 分钟，次数=${cfg.stock_trade_rate_limit ?? '不变'}`,
    });
  }
  // AI改写（大模型）配置：API Key / Base URL / 模型 / 龙语、鱼八股、豆包腔各自的开关和提示词
  if (['llm_enabled', 'llm_api_key', 'llm_base_url', 'llm_model', 'llm_longyu_enabled', 'llm_yubagu_enabled', 'llm_doubao_enabled', 'llm_longyu_prompt', 'llm_yubagu_prompt', 'llm_doubao_prompt'].some((k) => k in b)) {
    const patch: { enabled?: number; api_key?: string; base_url?: string; model?: string; longyu_enabled?: number; yubagu_enabled?: number; doubao_enabled?: number; longyu_prompt?: string; yubagu_prompt?: string; doubao_prompt?: string } = {};
    if ('llm_enabled' in b) patch.enabled = b.llm_enabled ? 1 : 0;
    if ('llm_longyu_enabled' in b) patch.longyu_enabled = b.llm_longyu_enabled ? 1 : 0;
    if ('llm_yubagu_enabled' in b) patch.yubagu_enabled = b.llm_yubagu_enabled ? 1 : 0;
    if ('llm_doubao_enabled' in b) patch.doubao_enabled = b.llm_doubao_enabled ? 1 : 0;
    if ('llm_longyu_prompt' in b) {
      const lp = String(b.llm_longyu_prompt ?? '').replace(/\r\n?/g, '\n');
      if (lp.length > 20000) return jsonError(400, '龙语提示词过长（最多 20000 字符）');
      if (!lp.trim()) return jsonError(400, '龙语提示词不能为空；要改回默认请重新填写默认提示词');
      patch.longyu_prompt = lp;
    }
    if ('llm_yubagu_prompt' in b) {
      const yp = String(b.llm_yubagu_prompt ?? '').replace(/\r\n?/g, '\n');
      if (yp.length > 20000) return jsonError(400, '鱼八股提示词过长（最多 20000 字符）');
      if (!yp.trim()) return jsonError(400, '鱼八股提示词不能为空；要改回默认请重新填写默认提示词');
      patch.yubagu_prompt = yp;
    }
    if ('llm_doubao_prompt' in b) {
      const dp = String(b.llm_doubao_prompt ?? '').replace(/\r\n?/g, '\n');
      if (dp.length > 20000) return jsonError(400, '豆包腔提示词过长（最多 20000 字符）');
      if (!dp.trim()) return jsonError(400, '豆包腔提示词不能为空；要改回默认请重新填写默认提示词');
      patch.doubao_prompt = dp;
    }
    const rawKey = String(b.llm_api_key ?? '').trim();
    // API Key 留空 = 不修改（页面不回显完整 key）
    if (rawKey !== '') patch.api_key = rawKey;
    if ('llm_base_url' in b) {
      const u = String(b.llm_base_url ?? '').trim() || 'https://api.deepseek.com/v1';
      if (!/^https?:\/\//i.test(u)) return jsonError(400, 'API Base URL 须以 http:// 或 https:// 开头');
      patch.base_url = u;
    }
    if ('llm_model' in b) patch.model = String(b.llm_model ?? '').trim() || 'deepseek-chat';
    await saveLlmConfig(env.DB, patch);
    await addAudit(env.DB, {
      actor_id: mod.discord_id,
      actor_name: mod.username,
      action: 'SETTINGS_LLM_REWRITE',
      detail: `AI改写大模型设置：龙语=${patch.longyu_enabled === undefined ? '不变' : patch.longyu_enabled ? '开' : '关'}，鱼八股=${patch.yubagu_enabled === undefined ? '不变' : patch.yubagu_enabled ? '开' : '关'}，豆包腔=${patch.doubao_enabled === undefined ? '不变' : patch.doubao_enabled ? '开' : '关'}，BaseURL=${patch.base_url ?? '不变'}，模型=${patch.model ?? '不变'}，APIKey=${patch.api_key ? '已更新' : '不变'}，龙语提示词=${patch.longyu_prompt === undefined ? '不变' : '已更新'}，鱼八股提示词=${patch.yubagu_prompt === undefined ? '不变' : '已更新'}，豆包腔提示词=${patch.doubao_prompt === undefined ? '不变' : '已更新'}`,
    });
  }
  // Claude翻译器 正则检测配置：三个内置检测开关 + 自定义关键词正则（一行一条）
  if (['claude_simp', 'claude_trad', 'claude_punct', 'claude_regex'].some((k) => k in b)) {
    const patch: { simp?: boolean; trad?: boolean; punct?: boolean; regex?: string } = {};
    if ('claude_simp' in b) patch.simp = !!b.claude_simp;
    if ('claude_trad' in b) patch.trad = !!b.claude_trad;
    if ('claude_punct' in b) patch.punct = !!b.claude_punct;
    if ('claude_regex' in b) {
      const rgx = String(b.claude_regex ?? '').replace(/\r\n?/g, '\n');
      const err = validateCustomRegexes(rgx);
      if (err) return jsonError(400, err);
      patch.regex = rgx;
    }
    await saveClaudeFilterConfig(env.DB, patch);
    await addAudit(env.DB, {
      actor_id: mod.discord_id,
      actor_name: mod.username,
      action: 'SETTINGS_CLAUDE_FILTER',
      detail: `Claude翻译器检测规则：简体=${patch.simp === undefined ? '不变' : patch.simp ? '开' : '关'}，繁体=${patch.trad === undefined ? '不变' : patch.trad ? '开' : '关'}，中文标点=${patch.punct === undefined ? '不变' : patch.punct ? '开' : '关'}，自定义正则=${patch.regex === undefined ? '不变' : '已更新'}`,
    });
  }
  if (roleKeysPresent.length) await addAudit(env.DB, {
    actor_id: mod.discord_id,
    actor_name: mod.username,
    action: 'SETTINGS_UPDATE',
    detail: `更新 Bot 身份组配置：管理=${cfg.admin_role_id || '空'} 版主=${cfg.mod_role_id || '空'} 答疑区版主=${cfg.qa_role_id || '空'} 关闭股市=${cfg.stock_close_role_id || '空'} 移除身份组1=${cfg.unrole_role_id || '空'} 移除身份组2=${cfg.unrole_role_id2 || '空'} 违例者=${cfg.violator_role_id || '空'} 申诉频道=${cfg.appeal_channel_id || '空'} 申诉资格身份组=${cfg.appeal_role_id || '空'} 留档频道=${cfg.archive_channel_id || '空'}`,
  });
  return json({ ok: true, ...cfg });
}
