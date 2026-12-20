/** Worker 环境绑定 */
export interface Env {
  DB: D1Database;
  /** 独立指标库：usage_daily 等非事务观测数据；旧部署未绑定时回退核心 DB。 */
  METRICS_DB?: D1Database;
  /** 独立辅助库：AI 改写日志、Webhook 缓存与模型配置；道具库存仍留核心 DB。 */
  AUX_DB?: D1Database;
  ASSETS: Fetcher;
  DISCORD_CLIENT_ID: string;
  DISCORD_CLIENT_SECRET: string;
  SESSION_SECRET: string;
  WEBHOOK_URL: string;
  /** Bot Token：用于检测登录者的服务器成员权限（自动注册管理员） */
  BOT_TOKEN?: string;
  /** 服务器 ID：权限检测针对的 Discord 服务器 */
  GUILD_ID?: string;
  /** 站点对外地址（默认 https://fs.achenyan.xyz），本地 dev 时设为 http://localhost:8787 */
  ORIGIN?: string;
  /** 临时运维访问门：到期时间（Unix 毫秒）。未设置、非法或到期后不生效。 */
  ACCESS_GATE_UNTIL_MS?: string;
  /** 临时运维访问门生效期间允许的 Cloudflare 客户端 IP，逗号分隔。 */
  ACCESS_GATE_ALLOW_IPS?: string;
  /** 拔除身份组处罚的默认「要移除的角色 ID」（处罚项未单独指定时使用） */
  UNROLE_ROLE_ID?: string;
  /** 拔除身份组处罚的默认「违例者特供角色 ID」（处罚项未单独指定时使用） */
  VIOLATOR_ROLE_ID?: string;
  /** 可使用 /处罚 的「版主」身份组名称（默认「版主」） */
  MOD_ROLE_NAME?: string;
  /** Discord 应用公钥（Hex，用于交互验签；不填则自动从 applications/@me 的 verify_key 获取） */
  DISCORD_PUBLIC_KEY?: string;
  /** 可选：R2 桶，用于持久化保存处罚/申诉证据（未绑定则退回原始 URL） */
  EVIDENCE?: R2Bucket;
  /** 热度 bot 推送日榜的共享密钥（HMAC-SHA256） */
  HEAT_WEBHOOK_SECRET?: string;
  /** 独立测试版开关：启用账密管理员登录与 FSfarm 用户名 Cookie 账户 */
  TEST_MODE?: string;
  /** 测试版唯一所有者登录名 */
  ADMIN_USERNAME?: string;
  /** 测试版所有者密码哈希：pbkdf2_sha256$iterations$saltHex$hashHex */
  ADMIN_PASSWORD_HASH?: string;
}

/** 会话载荷（HMAC 签名的 Cookie） */
export interface SessionPayload {
  uid: string; // discord_id
  name: string; // username
  role: string;
  exp: number; // 过期时间戳(秒)
}

export interface Moderator {
  discord_id: string;
  username: string;
  role: string;
  created_at: string;
}

export interface PunishmentItem {
  id?: number;
  punishment_id?: number;
  type: 'KICK' | 'WARN' | 'MUTE' | 'UNROLE' | 'CUSTOM';
  label?: string | null; // 自定义类型的名称（CUSTOM 时必填）
  duration: number | null; // 时长数值（PERMANENT/无时长为 null）
  unit: 'MINUTE' | 'HOUR' | 'DAY' | 'PERMANENT' | null;
  /** UNROLE 专用：要移除的身份组 ID（空则用环境变量 UNROLE_ROLE_ID 默认值） */
  role_id?: string | null;
  /** UNROLE 专用：要添加的「违例者特供」身份组 ID（空则用 VIOLATOR_ROLE_ID 默认值） */
  grant_role_id?: string | null;
  /** 实际已移除、待恢复的身份组 ID（逗号分隔） */
  restore_roles?: string | null;
  /** 实际已添加的违例者身份组 ID（到期/结束后移除） */
  added_role?: string | null;
  /** 已恢复时间（空=待恢复） */
  restored_at?: string | null;
}

/** 展示状态：EXPIRED 为 ACTIVE 且已到期、等待管理员确认；AUTO_ENDED 为警告类到期后自动结束（无需确认） */
export type EffStatus = 'ACTIVE' | 'EXPIRED' | 'AUTO_ENDED' | 'ENDED' | 'REVOKED';

export interface Punishment {
  id: number;
  user_id: string;
  user_name: string;
  reason: string;
  moderator_id: string;
  moderator_name: string;
  created_at: string;
  expires_at: string | null;
  status: 'ACTIVE' | 'ENDED' | 'REVOKED';
  eff_status?: EffStatus; // API 返回的展示状态（含动态 EXPIRED）
  ended_by: string | null;
  ended_by_name: string | null;
  ended_at: string | null;
  revoked_by: string | null;
  revoked_by_name: string | null;
  revoked_at: string | null;
  revoked_reason: string | null;
  evidence_url?: string | null; // 处罚留档附图 URL
  avatar_hash?: string | null; // LEFT JOIN users 时附带
  items: PunishmentItem[]; // 处罚项列表（多选类型）
}

export interface AuditEntry {
  id: number;
  actor_id: string;
  actor_name: string;
  action: string;
  detail: string | null;
  created_at: string;
}

export const PUNISHMENT_TYPES = ['KICK', 'WARN', 'MUTE', 'UNROLE', 'CUSTOM'] as const;
export const MODERATOR_ROLES = ['owner', 'admin'] as const;
