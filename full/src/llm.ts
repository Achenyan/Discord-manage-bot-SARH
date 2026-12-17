/** AI改写（大模型）配置（后台设置页维护，存在 D1 的单行表 llm_config 里）
 *  - enabled：旧版总开关（保留兼容；实际按 longyu_enabled / yubagu_enabled 分别判定）
 *  - longyu_*：龙语改写（GPT翻译器）的开关与提示词
 *  - yubagu_*：鱼八股改写（Deepseek翻译器）的开关与提示词
 */

export interface LlmConfig {
  enabled: boolean;
  api_key: string;
  base_url: string;
  model: string;
  /** 是否启用龙语改写 */
  longyu_enabled: boolean;
  /** 是否启用鱼八股改写 */
  yubagu_enabled: boolean;
  /** 是否启用豆包腔改写 */
  doubao_enabled: boolean;
  /** 自定义龙语提示词；空串 = 使用代码内置默认提示词 */
  longyu_prompt: string;
  /** 自定义鱼八股提示词；空串 = 使用代码内置默认提示词 */
  yubagu_prompt: string;
  /** 自定义豆包腔提示词；空串 = 使用代码内置默认提示词 */
  doubao_prompt: string;
}

export const DEFAULT_LLM_BASE_URL = 'https://api.deepseek.com/v1';
export const DEFAULT_LLM_MODEL = 'deepseek-chat';

export async function getLlmConfig(db: D1Database): Promise<LlmConfig> {
  try {
    const row = await db
      .prepare('SELECT enabled, api_key, base_url, model, longyu_enabled, yubagu_enabled, doubao_enabled, longyu_prompt, yubagu_prompt, doubao_prompt FROM llm_config WHERE id = 1')
      .first<{
        enabled: number;
        api_key: string;
        base_url: string;
        model: string;
        longyu_enabled: number;
        yubagu_enabled: number;
        doubao_enabled: number;
        longyu_prompt: string;
        yubagu_prompt: string;
        doubao_prompt: string;
      }>();
    const legacyEnabled = Number(row?.enabled ?? 0) === 1;
    return {
      enabled: legacyEnabled,
      api_key: String(row?.api_key ?? ''),
      base_url: String(row?.base_url || DEFAULT_LLM_BASE_URL),
      model: String(row?.model || DEFAULT_LLM_MODEL),
      longyu_enabled: row ? Number(row.longyu_enabled ?? 1) === 1 : legacyEnabled,
      yubagu_enabled: row ? Number(row.yubagu_enabled ?? 1) === 1 : legacyEnabled,
      doubao_enabled: row ? Number(row.doubao_enabled ?? 1) === 1 : legacyEnabled,
      longyu_prompt: String(row?.longyu_prompt ?? ''),
      yubagu_prompt: String(row?.yubagu_prompt ?? ''),
      doubao_prompt: String(row?.doubao_prompt ?? ''),
    };
  } catch (e) {
    console.error('[llm] getLlmConfig error', e);
    return {
      enabled: false,
      api_key: '',
      base_url: DEFAULT_LLM_BASE_URL,
      model: DEFAULT_LLM_MODEL,
      longyu_enabled: false,
      yubagu_enabled: false,
      doubao_enabled: false,
      longyu_prompt: '',
      yubagu_prompt: '',
      doubao_prompt: '',
    };
  }
}

export async function saveLlmConfig(
  db: D1Database,
  patch: {
    enabled?: number | boolean;
    api_key?: string;
    base_url?: string;
    model?: string;
    longyu_enabled?: number | boolean;
    yubagu_enabled?: number | boolean;
    doubao_enabled?: number | boolean;
    longyu_prompt?: string;
    yubagu_prompt?: string;
    doubao_prompt?: string;
  }
): Promise<void> {
  const cur = await getLlmConfig(db);
  const enabled = patch.enabled === undefined ? (cur.enabled ? 1 : 0) : patch.enabled ? 1 : 0;
  const apiKey = patch.api_key === undefined ? cur.api_key : patch.api_key;
  const baseUrl = patch.base_url === undefined ? cur.base_url : patch.base_url;
  const model = patch.model === undefined ? cur.model : patch.model;
  const longyuEnabled = patch.longyu_enabled === undefined ? (cur.longyu_enabled ? 1 : 0) : patch.longyu_enabled ? 1 : 0;
  const yubaguEnabled = patch.yubagu_enabled === undefined ? (cur.yubagu_enabled ? 1 : 0) : patch.yubagu_enabled ? 1 : 0;
  const doubaoEnabled = patch.doubao_enabled === undefined ? (cur.doubao_enabled ? 1 : 0) : patch.doubao_enabled ? 1 : 0;
  const longyuPrompt = patch.longyu_prompt === undefined ? cur.longyu_prompt : patch.longyu_prompt;
  const yubaguPrompt = patch.yubagu_prompt === undefined ? cur.yubagu_prompt : patch.yubagu_prompt;
  const doubaoPrompt = patch.doubao_prompt === undefined ? cur.doubao_prompt : patch.doubao_prompt;
  await db
    .prepare(
      'INSERT INTO llm_config (id, enabled, api_key, base_url, model, longyu_enabled, yubagu_enabled, doubao_enabled, longyu_prompt, yubagu_prompt, doubao_prompt, updated_at) ' +
        "VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now')) " +
        'ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled, api_key = excluded.api_key, base_url = excluded.base_url, model = excluded.model, ' +
        'longyu_enabled = excluded.longyu_enabled, yubagu_enabled = excluded.yubagu_enabled, doubao_enabled = excluded.doubao_enabled, ' +
        'longyu_prompt = excluded.longyu_prompt, yubagu_prompt = excluded.yubagu_prompt, doubao_prompt = excluded.doubao_prompt, ' +
        "updated_at = datetime('now')"
    )
    .bind(enabled, apiKey, baseUrl, model, longyuEnabled, yubaguEnabled, doubaoEnabled, longyuPrompt, yubaguPrompt, doubaoPrompt)
    .run();
}

/** 脱敏展示：保留前 3 位和后 4 位 */
export function maskLlmKey(key: string): string {
  const k = String(key || '');
  if (!k) return '';
  if (k.length <= 8) return '••••';
  return k.slice(0, 3) + '••••••' + k.slice(-4);
}
