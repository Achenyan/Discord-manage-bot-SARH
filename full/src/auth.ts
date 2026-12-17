/** 认证：Discord OAuth2 登录 + HMAC 签名会话 Cookie（无状态） */
import { buildAuthorizeUrl, exchangeCode, getMemberRoles } from './discord';
import { countModerators, getModerator, upsertUser, addModerator } from './db';
import { hasManagePermission } from './guildcheck';
import type { Env, Moderator, SessionPayload } from './types';

const COOKIE_NAME = 'dsm_session';
const STATE_COOKIE = 'dsm_oauth_state';
const NEXT_COOKIE = 'dsm_oauth_next';
const SESSION_TTL_SEC = 7 * 24 * 3600; // 7 天

function bytesToB64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlToBytes(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
function b64urlEncodeText(s: string): string {
  return bytesToB64url(new TextEncoder().encode(s));
}
function b64urlDecodeText(s: string): string {
  return new TextDecoder().decode(b64urlToBytes(s));
}

async function sign(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return bytesToB64url(new Uint8Array(sig));
}

function signPayload(payload: SessionPayload, secret: string): Promise<string> {
  return sign(secret, JSON.stringify(payload));
}

export async function makeSessionCookie(payload: SessionPayload, secret: string, secure = false): Promise<string> {
  const body = b64urlEncodeText(JSON.stringify(payload));
  const sig = await signPayload(payload, secret);
  const secureAttr = secure ? '; Secure' : '';
  return `${COOKIE_NAME}=${body}.${sig}; Path=/; HttpOnly; SameSite=Lax${secureAttr}; Max-Age=${SESSION_TTL_SEC}`;
}

export function clearSessionCookie(secure = false): string {
  const secureAttr = secure ? '; Secure' : '';
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax${secureAttr}; Max-Age=0`;
}

/** 恒定时间字符串比较，避免签名比较的时序侧信道 */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** 生产（HTTPS 站点）才设置 Secure Cookie；本地 http dev 不设置，否则浏览器不写入登录态 */
function isSecureOrigin(env: Env): boolean {
  return (env.ORIGIN ?? 'https://fs.achenyan.xyz').startsWith('https://');
}

function getCookie(request: Request, name: string): string | null {
  const header = request.headers.get('Cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return rest.join('=');
  }
  return null;
}

async function parseSession(request: Request, env: Env): Promise<SessionPayload | null> {
  const raw = getCookie(request, COOKIE_NAME);
  if (!raw) return null;
  const dot = raw.lastIndexOf('.');
  if (dot <= 0) return null;
  const body = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  try {
    const payload = JSON.parse(b64urlDecodeText(body)) as SessionPayload;
    const expected = await signPayload(payload, env.SESSION_SECRET);
    if (!timingSafeEqual(expected, sig)) {
      console.error('[auth] session signature mismatch');
      return null;
    }
    if (payload.exp * 1000 < Date.now()) return null;
    return payload;
  } catch (e) {
    console.error('[auth] parse error:', e);
    return null;
  }
}

/**
 * 解析会话并校验管理员身份是否仍有效（白名单被移除后立即失效）。
 * 返回: { ok: true, moderator } 或 { ok: false, reason: 'unauthorized' | 'unauthenticated' }
 */
export async function getSession(
  request: Request,
  env: Env
): Promise<{ ok: true; moderator: Moderator } | { ok: false; reason: 'unauthorized' | 'unauthenticated' }> {
  const payload = await parseSession(request, env);
  if (!payload) return { ok: false, reason: 'unauthenticated' };
  const mod = await getModerator(env.DB, payload.uid);
  if (!mod) return { ok: false, reason: 'unauthorized' };
  return { ok: true, moderator: mod };
}

/** 只校验 HMAC 会话，不要求是后台管理员；供 FS农场网页版普通成员登录态使用 */
export async function getAnySession(request: Request, env: Env): Promise<SessionPayload | null> {
  return await parseSession(request, env);
}

/** 只允许站内已知登录后跳转目标，避免开放重定向 */
function safeNext(raw: string | null | undefined): string {
  const s = String(raw || '').trim();
  if (s === '/FSfarm' || s === '/FSfarm/') return '/FSfarm/';
  return '/';
}

function clearNextCookie(): string {
  return `${NEXT_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

/** 需要 owner 权限 */
export async function requireOwner(
  request: Request,
  env: Env
): Promise<{ ok: true; moderator: Moderator } | { ok: false; status: number; error: string }> {
  const s = await getSession(request, env);
  if (!s.ok) return { ok: false, status: s.reason === 'unauthorized' ? 403 : 401, error: s.reason === 'unauthorized' ? '无管理权限' : '未登录' };
  if (s.moderator.role !== 'owner') return { ok: false, status: 403, error: '仅 owner 可执行此操作' };
  return s;
}

// ---------- OAuth 流程 ----------

function redirectUri(env: Env): string {
  // 回调地址固定为站内路径，兼容本地 dev（localhost 端口自动带入）
  const origin = env.ORIGIN ?? 'https://fs.achenyan.xyz';
  return `${origin}/api/auth/callback`;
}

function randomState(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return bytesToB64url(bytes);
}

/** GET /api/auth/login → 302 跳转 Discord 授权页 */
export async function handleLogin(request: Request, env: Env): Promise<Response> {
  const state = randomState();
  const url = buildAuthorizeUrl(env.DISCORD_CLIENT_ID, redirectUri(env), state);
  const stateCookie = `${STATE_COOKIE}=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600`;
  const next = safeNext(new URL(request.url).searchParams.get('next'));
  const nextCookie = `${NEXT_COOKIE}=${encodeURIComponent(next)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600`;
  const headers = new Headers();
  headers.set('Location', url);
  headers.append('Set-Cookie', stateCookie);
  headers.append('Set-Cookie', nextCookie);
  return new Response(null, { status: 302, headers });
}

/** GET /api/auth/callback → 换取身份，校验白名单，签发会话 */
export async function handleCallback(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const stateCookie = getCookie(request, STATE_COOKIE);
  if (!code || !state || !stateCookie || state !== stateCookie) {
    return htmlResponse(400, '登录状态无效，请重新登录');
  }
  try {
    const user = await exchangeCode(env.DISCORD_CLIENT_ID, env.DISCORD_CLIENT_SECRET, code, redirectUri(env));
    const nextRaw = getCookie(request, NEXT_COOKIE);
    let next = '/';
    if (nextRaw) {
      try { next = safeNext(decodeURIComponent(nextRaw)); } catch { next = '/'; }
    }
    // FS农场网页版：任意服务器成员都可登录（普通成员会话 role=member），数据和 Discord 指令版共用 D1
    if (next === '/FSfarm/') {
      const guildId = env.GUILD_ID || '1512169941921562705';
      if (env.BOT_TOKEN) {
        const roles = await getMemberRoles(env.BOT_TOKEN, guildId, user.id).catch(() => null);
        if (roles === null) return htmlResponse(403, '你还没有加入本服务器，请先加入 Discord 服务器后再登录 FS农场。');
      }
      await upsertUser(env.DB, {
        discord_id: user.id,
        username: user.username,
        global_name: user.global_name,
        avatar_hash: user.avatar,
      });
      const payload: SessionPayload = {
        uid: user.id,
        name: user.global_name || user.username,
        role: 'member',
        exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SEC,
      };
      const headers = new Headers();
      headers.set('Location', next);
      headers.append('Set-Cookie', await makeSessionCookie(payload, env.SESSION_SECRET, isSecureOrigin(env)));
      headers.append('Set-Cookie', clearNextCookie());
      return new Response(null, { status: 302, headers });
    }
    // 引导机制：第一个 OAuth 登录者自动成为 owner；之后的新用户走自动注册（检测服务器管理权限）
    let mod = await getModerator(env.DB, user.id);
    if (!mod) {
      if ((await countModerators(env.DB)) === 0) {
        await addModerator(env.DB, { discord_id: user.id, username: user.username, role: 'owner' });
        mod = await getModerator(env.DB, user.id);
      } else {
        const pass = await hasManagePermission(env, user.id);
        if (pass) {
          await addModerator(env.DB, { discord_id: user.id, username: user.username, role: 'admin' });
          mod = await getModerator(env.DB, user.id);
        } else {
          return deniedPage();
        }
      }
    }
    await upsertUser(env.DB, {
      discord_id: user.id,
      username: user.username,
      global_name: user.global_name,
      avatar_hash: user.avatar,
    });
    const payload: SessionPayload = {
      uid: mod!.discord_id,
      name: mod!.username,
      role: mod!.role,
      exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SEC,
    };
    const headers = new Headers();
    headers.set('Location', next);
    headers.append('Set-Cookie', await makeSessionCookie(payload, env.SESSION_SECRET, isSecureOrigin(env)));
    headers.append('Set-Cookie', clearNextCookie());
    return new Response(null, { status: 302, headers });
  } catch (e) {
    console.error('OAuth callback error:', e);
    return htmlResponse(500, 'Discord 登录失败，请稍后重试');
  }
}

/** GET /api/auth/me → 当前会话状态 */
export async function handleMe(request: Request, env: Env): Promise<Response> {
  const s = await getSession(request, env);
  if (!s.ok) return json({ loggedIn: false });
  return json({ loggedIn: true, moderator: s.moderator });
}

export async function handleLogout(request: Request, env: Env): Promise<Response> {
  const next = safeNext(new URL(request.url).searchParams.get('next'));
  const headers = new Headers();
  headers.set('Location', next);
  headers.append('Set-Cookie', clearSessionCookie(isSecureOrigin(env)));
  headers.append('Set-Cookie', clearNextCookie());
  return new Response(null, { status: 302, headers });
}

// ---------- 工具 ----------

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

export function jsonError(status: number, error: string): Response {
  return json({ error }, status);
}

/** 权限不足拒绝页 */
function deniedPage(): Response {
  return new Response(
    `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>访问被拒绝</title></head>
     <body style="font-family:sans-serif;background:#d0c782;color:#3b3a22;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">
     <div style="position:relative;width:100%;max-width:380px;padding:24px">
       <div style="background:#faf8ec;border:1px solid #b3a96b;border-radius:12px;padding:32px 28px;text-align:center;box-shadow:0 8px 32px rgba(60,58,34,.25)">
         <h2 style="margin:0 0 8px;font-size:20px;color:#a8622f">你不是管理员你点什么？</h2>
         <p style="font-size:13px;color:#6f6a44;line-height:1.7;margin:0 0 20px">
           管理员注册需要服务器管理权限（管理类权限超过 5 项）。<br>
           如果你认为这是误判，请联系服务器 owner 处理。
         </p>
         <a href="/" style="display:inline-block;padding:10px 28px;background:#7d7838;color:#fff;border-radius:8px;text-decoration:none;font-size:14px;font-weight:600">返回首页</a>
       </div>
     </div></body></html>`,
    { status: 403, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  );
}

function htmlResponse(status: number, message: string): Response {
  return new Response(
    `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>登录结果</title></head>
     <body style="font-family:sans-serif;background:#d0c782;color:#3b3a22;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">
     <div style="text-align:center;max-width:420px;padding:32px;background:#faf8ec;border:1px solid #b3a96b;border-radius:12px">
       <h2 style="margin-top:0;color:#3b3a22">${status}</h2>
       <p>${message}</p>
       <p><a href="/" style="color:#7d7838">返回首页</a></p>
     </div></body></html>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  );
}
