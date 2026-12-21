/** FS农场 · 偷菜券：每累计 6 个收获计数换 1 张，余数保留、上限 10 张、永久有效。 */
export const FARM_STEAL_TICKET_MAX = 10;
export const FARM_STEAL_TICKET_UNITS_PER_TICKET = 6;

export interface FarmStealTicketState {
  tickets: number;
  /** 下一张偷菜券的收获计数进度（0–6，可为 0.5 的小数；长期收获/帮忙照料各 +0.5）。 */
  harvestProgress: number;
}

export async function getFarmStealTicketState(db: D1Database, guildId: string, userId: string): Promise<FarmStealTicketState> {
  const row = await db
    .prepare('SELECT tickets, harvest_progress FROM farm_steal_ticket_state WHERE guild_id = ? AND user_id = ?')
    .bind(guildId, userId)
    .first<{ tickets?: number; harvest_progress?: number }>()
    .catch(() => null);
  return {
    tickets: Math.max(0, Math.min(FARM_STEAL_TICKET_MAX, Math.trunc(Number(row?.tickets) || 0))),
    harvestProgress: Math.max(0, Math.min(FARM_STEAL_TICKET_UNITS_PER_TICKET, Number(row?.harvest_progress) || 0)),
  };
}

/**
 * 供收获 batch 内使用的偷菜券累计语句：必须紧跟着成功的 DELETE RETURNING（之前的 changes()=数量）之后执行，
 * 只有上一句确实删掉了作物格时才会累计。EXCLUDED.tickets / harvest_progress 是本次新增的整张数与余数。
 * 达 10 张后不再发券且清空残留进度（新券作废）；用掉券后重新从 0 开始累计。
 */
export function buildFarmStealTicketGrantStatement(db: D1Database, guildId: string, userId: string, units: number): D1PreparedStatement {
  const n = Math.max(0, Number(units) || 0);
  const earned = Math.floor(n / FARM_STEAL_TICKET_UNITS_PER_TICKET);
  const remainder = n % FARM_STEAL_TICKET_UNITS_PER_TICKET;
  return db.prepare(
    `INSERT INTO farm_steal_ticket_state (guild_id, user_id, tickets, harvest_progress, updated_at)
     SELECT ?, ?, ?, ?, datetime('now') WHERE changes() = 1
     ON CONFLICT(guild_id, user_id) DO UPDATE SET
       tickets = MIN(${FARM_STEAL_TICKET_MAX},
         farm_steal_ticket_state.tickets + excluded.tickets
         + CAST((farm_steal_ticket_state.harvest_progress + excluded.harvest_progress) / ${FARM_STEAL_TICKET_UNITS_PER_TICKET} AS INTEGER)),
       harvest_progress = CASE
         WHEN farm_steal_ticket_state.tickets + excluded.tickets
           + CAST((farm_steal_ticket_state.harvest_progress + excluded.harvest_progress) / ${FARM_STEAL_TICKET_UNITS_PER_TICKET} AS INTEGER) >= ${FARM_STEAL_TICKET_MAX}
         THEN 0
         ELSE (farm_steal_ticket_state.harvest_progress + excluded.harvest_progress)
           - CAST((farm_steal_ticket_state.harvest_progress + excluded.harvest_progress) / ${FARM_STEAL_TICKET_UNITS_PER_TICKET} AS INTEGER) * ${FARM_STEAL_TICKET_UNITS_PER_TICKET}
       END,
       updated_at = datetime('now')
     RETURNING tickets, harvest_progress`
  ).bind(guildId, userId, earned, remainder);
}

/**
 * 腐烂花朵在拜访使用时：倒扣 1 点偷菜券进度（harvest_progress 下限 0，不扣已持有的偷菜券）。
 * 紧跟成功修改一行后执行，沿用 changes()=1 的原子链。
 */
export function buildFarmStealTicketPenaltyStatement(db: D1Database, guildId: string, userId: string, units = 1): D1PreparedStatement {
  const n = Math.max(0, Math.floor(Number(units) || 0));
  return db.prepare(
    'UPDATE farm_steal_ticket_state SET harvest_progress = MAX(0, harvest_progress - ?), updated_at = datetime(\'now\') WHERE guild_id = ? AND user_id = ? AND changes() = 1'
  ).bind(n, guildId, userId);
}

/** 直接为玩家增加收获格数（成功收获后单独调用/测试用）；返回增加后的状态。 */
export async function addFarmStealTicketUnits(db: D1Database, guildId: string, userId: string, units: number): Promise<FarmStealTicketState> {
  const n = Math.max(0, Number(units) || 0);
  if (n <= 0) return getFarmStealTicketState(db, guildId, userId);
  await db.prepare(
    `INSERT INTO farm_steal_ticket_state (guild_id, user_id, tickets, harvest_progress, updated_at)
     VALUES (?, ?, ?, ?, datetime('now'))
     ON CONFLICT(guild_id, user_id) DO UPDATE SET
       tickets = MIN(${FARM_STEAL_TICKET_MAX},
         farm_steal_ticket_state.tickets + excluded.tickets
         + CAST((farm_steal_ticket_state.harvest_progress + excluded.harvest_progress) / ${FARM_STEAL_TICKET_UNITS_PER_TICKET} AS INTEGER)),
       harvest_progress = CASE
         WHEN farm_steal_ticket_state.tickets + excluded.tickets
           + CAST((farm_steal_ticket_state.harvest_progress + excluded.harvest_progress) / ${FARM_STEAL_TICKET_UNITS_PER_TICKET} AS INTEGER) >= ${FARM_STEAL_TICKET_MAX}
         THEN 0
         ELSE (farm_steal_ticket_state.harvest_progress + excluded.harvest_progress)
           - CAST((farm_steal_ticket_state.harvest_progress + excluded.harvest_progress) / ${FARM_STEAL_TICKET_UNITS_PER_TICKET} AS INTEGER) * ${FARM_STEAL_TICKET_UNITS_PER_TICKET}
       END,
       updated_at = datetime('now')`
  ).bind(
    guildId, userId,
    Math.floor(n / FARM_STEAL_TICKET_UNITS_PER_TICKET), n % FARM_STEAL_TICKET_UNITS_PER_TICKET,
  ).run();
  return getFarmStealTicketState(db, guildId, userId);
}

/** 原子消耗 1 张偷菜券；没有券返回 false（不扣其他东西）。 */
export async function consumeFarmStealTicket(db: D1Database, guildId: string, userId: string): Promise<boolean> {
  const res = await db
    .prepare('UPDATE farm_steal_ticket_state SET tickets = tickets - 1, updated_at = datetime(\'now\') WHERE guild_id = ? AND user_id = ? AND tickets > 0')
    .bind(guildId, userId)
    .run();
  return ((res.meta as { changes?: number }).changes ?? 0) > 0;
}

export function farmStealTicketNeedText(state: FarmStealTicketState): string {
  const left = Math.max(0, FARM_STEAL_TICKET_UNITS_PER_TICKET - state.harvestProgress);
  return `偷菜券 ${state.tickets}/${FARM_STEAL_TICKET_MAX} 张（再累计 ${left} 个收获计数得下一张）`;
}
