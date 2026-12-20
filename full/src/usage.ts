import { FARM_READ_SCOPE, FarmReadScope } from './farm/request-context';
/** 用量自检：给每次请求的 D1 访问加一层计量，按天累加到 usage_daily。
 *
 * D1 没有"当前已读了多少行"的查询接口，只能自己数：
 * 每个 D1 查询结果都带 meta.rows_read / meta.rows_written，这里把它们累计起来。
 * first() 本身不返回 meta，所以内部改成 all() 取首行，语义不变。
 */
import type { Env } from './types';

export interface UsageMeter {
  rowsRead: number;
  rowsWritten: number;
  queries: number;
}

export function newMeter(): UsageMeter {
  return { rowsRead: 0, rowsWritten: 0, queries: 0 };
}

function tallyOne(res: unknown, meter: UsageMeter): void {
  const meta = (res as { meta?: { rows_read?: number; rows_written?: number } } | null)?.meta;
  if (!meta) return;
  meter.rowsRead += Number(meta.rows_read ?? 0);
  meter.rowsWritten += Number(meta.rows_written ?? 0);
  meter.queries += 1;
}

function tallyBatch(res: unknown, meter: UsageMeter): void {
  if (!Array.isArray(res)) {
    tallyOne(res, meter);
    return;
  }
  for (const one of res) tallyOne(one, meter);
}

type RequestDb = {
  meter: UsageMeter;
  reads: FarmReadScope;
  statements: WeakMap<D1PreparedStatement, { original: D1PreparedStatement; readOnly: boolean }>;
};

function wrapStatement(stmt: D1PreparedStatement, ctx: RequestDb, readOnly: boolean): D1PreparedStatement {
  const { meter, reads } = ctx;
  const execute = <T>(run: () => Promise<T>) => readOnly ? run() : reads.write(run);
  const proxy = new Proxy(stmt, {
    get(target, prop, recv) {
      const value = Reflect.get(target, prop, recv);
      if (typeof value !== 'function') return value;
      if (prop === 'bind') {
        return (...args: unknown[]) => wrapStatement(value.apply(target, args) as D1PreparedStatement, ctx, readOnly);
      }
      if (prop === 'first') {
        return (col?: string) => execute(async () => {
          const res = await (target as unknown as { all(): Promise<{ results?: Record<string, unknown>[] }> }).all();
          tallyOne(res, meter);
          const row = (res.results ?? [])[0] ?? null;
          if (col) return row ? (row[col] ?? null) : null;
          return row;
        });
      }
      if (prop === 'all' || prop === 'run' || prop === 'raw') {
        return (...args: unknown[]) =>
          execute(() => Promise.resolve(value.apply(target, args))).then((res) => {
            tallyOne(res, meter);
            return res;
          });
      }
      return value.bind(target);
    },
  });
  ctx.statements.set(proxy, { original: stmt, readOnly });
  return proxy;
}

/** 返回把 D1 访问计量的 env（只影响 DB，其余绑定原样透传） */
export function meterEnv(env: Env, meter: UsageMeter): Env {
  const db = env.DB as unknown as D1Database;
  const ctx: RequestDb = { meter, reads: new FarmReadScope(), statements: new WeakMap() };
  const proxiedDb = new Proxy(db, {
    get(target, prop, recv) {
      if (prop === FARM_READ_SCOPE) return ctx.reads;
      if (prop === 'prepare') {
        return (sql: string) => wrapStatement(target.prepare(sql), ctx, /^\s*SELECT\b/i.test(sql));
      }
      if (prop === 'batch') {
        return async (stmts: D1PreparedStatement[]) => {
          const info = stmts.map(s => ctx.statements.get(s));
          const run = () => target.batch(stmts.map((s, i) => info[i]?.original ?? s));
          const res = info.every(s => s?.readOnly) ? await run() : await ctx.reads.write(run);
          tallyBatch(res, meter);
          return res;
        };
      }
      if (prop === 'exec') {
        return async (sql: string) => {
          const res = await ctx.reads.write(() => target.exec(sql));
          meter.queries += 1;
          return res;
        };
      }
      const value = Reflect.get(target, prop, recv);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { ...env, DB: proxiedDb } as Env;
}

/** 月度配额（Workers 付费版 D1 包含量），用于算占用百分比 */
export const USAGE_QUOTA = {
  rowsReadPerMonth: 25_000_000_000,
  rowsWrittenPerMonth: 50_000_000,
  /** 按 30 天折算成每日预算 */
  get rowsReadPerDay() {
    return Math.round(this.rowsReadPerMonth / 30);
  },
  get rowsWrittenPerDay() {
    return Math.round(this.rowsWrittenPerMonth / 30);
  },
};

export interface UsageDay {
  day: string;
  rows_read: number;
  rows_written: number;
  queries: number;
}

/** 把本次请求的用量累加到当天 */
export async function recordUsage(db: D1Database, guildId: string, day: string, meter: UsageMeter): Promise<void> {
  if (!meter.queries) return;
  try {
    await db
      .prepare(
        `INSERT INTO usage_daily (guild_id, day, rows_read, rows_written, queries, updated_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(guild_id, day) DO UPDATE SET
           rows_read = rows_read + excluded.rows_read,
           rows_written = rows_written + excluded.rows_written,
           queries = queries + excluded.queries,
           updated_at = datetime('now')`
      )
      .bind(guildId, day, meter.rowsRead, meter.rowsWritten, meter.queries)
      .run();
  } catch (e) {
    console.error('[usage] record error', e);
  }
}

/** 最近 N 天的用量（新的在前） */
export async function listUsage(db: D1Database, guildId: string, days = 7): Promise<UsageDay[]> {
  const rows = await db
    .prepare('SELECT day, rows_read, rows_written, queries FROM usage_daily WHERE guild_id = ? ORDER BY day DESC LIMIT ?')
    .bind(guildId, Math.max(1, Math.min(60, days)))
    .all<UsageDay>();
  return (rows.results ?? []).map((r) => ({
    day: String(r.day),
    rows_read: Number(r.rows_read),
    rows_written: Number(r.rows_written),
    queries: Number(r.queries),
  }));
}
