/** 股票商店：用股票份额（股）兑换奖励身份组或鸡屎。
 *
 *  - 每个商品至少一种「消耗股」（symbol + 数量），可以叠加多种（资历证券 / FS股 / 各板块股）
 *  - 商品类型：ROLE（奖励身份组，逻辑同资历商店）/ JISHI（直接换鸡屎）
 *  - 新加板块股后无需迁移，选择框直接从 stock_sectors 拉取
 */
import type { Env } from './types';
import { MAIN_SYMBOL, FS_SYMBOL, getSymbolName } from './stock';
import { addOrExtendWardrobe } from './seniority';
import { getUserStockPositions } from './stocktrading';
import { addChickenShit, formatJin } from './currency';
import { vipEffectParts, vipLimitText } from './vip';

export interface StockShopCost {
  symbol: string;
  quantity: number;
}

export interface StockShopItem {
  id: number;
  guild_id: string;
  name: string;
  item_type: string;
  role_id: string;
  duration_minutes: number | null;
  jishi_amount: number;
  per_user_limit: number | null;
  limit_reset_hours: number;
  stock: number | null;
  announce: number;
  enabled: number;
  sort_order: number;
  /** VIP 卡：手续费减免（百分点）、积累税减免（百分点）、做空名义额上限增加（资历）、有效期（小时，0=不限）、可用次数（0=不限） */
  vip_fee_cut?: number;
  vip_tax_cut?: number;
  vip_short_cap_add?: number;
  vip_duration_hours?: number;
  vip_max_uses?: number;
  costs: StockShopCost[];
}

/** 股票名称（商店展示用）：资历证券 / FS股 / XX股 */
export function stockShopSymbolName(symbol: string, rawName: string): string {
  if (symbol === MAIN_SYMBOL) return rawName;
  if (symbol === FS_SYMBOL) return 'FS股';
  return rawName.endsWith('股') ? rawName : `${rawName}股`;
}

/** 保存股票商店商品顺序（完整有序 ID 集合） */
export async function reorderStockShopItems(db: D1Database, guildId: string, ids: number[]): Promise<{ ok: boolean; error?: string }> {
  const cur = await db.prepare('SELECT id FROM stock_shop_items WHERE guild_id = ?').bind(guildId).all<{ id: number }>();
  const current = new Set((cur.results ?? []).map((r) => Number(r.id)));
  if (!Array.isArray(ids) || ids.length !== current.size) return { ok: false, error: `商品集合不完整（共 ${current.size} 个，收到 ${Array.isArray(ids) ? ids.length : 0} 个），请刷新后重试` };
  const seen = new Set<number>();
  for (const id of ids) {
    const n = Number(id);
    if (!Number.isInteger(n) || !current.has(n) || seen.has(n)) return { ok: false, error: '商品 ID 无效、重复或不属于当前服务器' };
    seen.add(n);
  }
  const stmts = ids.map((id, idx) => db.prepare('UPDATE stock_shop_items SET sort_order = ? WHERE guild_id = ? AND id = ?').bind(idx + 1, guildId, Number(id)));
  if (stmts.length) await db.batch(stmts);
  return { ok: true };
}
export async function listStockShopItems(db: D1Database, guildId: string, onlyEnabled = false): Promise<StockShopItem[]> {
  const items = await db
    .prepare(`SELECT * FROM stock_shop_items WHERE guild_id = ?${onlyEnabled ? ' AND enabled = 1' : ''} ORDER BY sort_order ASC, id ASC`)
    .bind(guildId)
    .all<Omit<StockShopItem, 'costs'>>();
  const rows = items.results ?? [];
  if (!rows.length) return [];
  const costs = await db.prepare('SELECT item_id, symbol, quantity FROM stock_shop_costs WHERE guild_id = ? ORDER BY id ASC').bind(guildId).all<{ item_id: number; symbol: string; quantity: number }>();
  const byItem = new Map<number, StockShopCost[]>();
  for (const c of costs.results ?? []) {
    const list = byItem.get(Number(c.item_id)) ?? [];
    list.push({ symbol: String(c.symbol), quantity: Number(c.quantity) });
    byItem.set(Number(c.item_id), list);
  }
  return rows.map((r) => ({ ...r, costs: byItem.get(Number(r.id)) ?? [] }));
}

export interface SaveStockShopInput {
  id?: number | null;
  name: string;
  item_type: string;
  role_id?: string;
  duration_minutes?: number | null;
  jishi_amount?: number;
  per_user_limit?: number | null;
  limit_reset_hours?: number;
  stock?: number | null;
  announce?: number;
  enabled?: number;
  vip_fee_cut?: number;
  vip_tax_cut?: number;
  vip_short_cap_add?: number;
  vip_duration_hours?: number;
  vip_max_uses?: number;
  costs: StockShopCost[];
}

export async function saveStockShopItem(db: D1Database, guildId: string, input: SaveStockShopInput): Promise<number> {
  const costs = input.costs.filter((c) => c.symbol && Number.isFinite(c.quantity) && c.quantity > 0);
  let itemId = Number(input.id || 0);
  if (itemId) {
    await db
      .prepare(
        'UPDATE stock_shop_items SET name = ?, item_type = ?, role_id = ?, duration_minutes = ?, jishi_amount = ?, per_user_limit = ?, limit_reset_hours = ?, stock = ?, announce = ?, enabled = ?, vip_fee_cut = ?, vip_tax_cut = ?, vip_short_cap_add = ?, vip_duration_hours = ?, vip_max_uses = ? WHERE id = ? AND guild_id = ?'
      )
      .bind(
        input.name,
        input.item_type,
        input.role_id || '',
        input.duration_minutes ?? null,
        Math.max(0, Number(input.jishi_amount || 0)),
        input.per_user_limit ?? null,
        Math.max(0, Math.trunc(Number(input.limit_reset_hours || 0))),
        input.stock ?? null,
        input.announce ? 1 : 0,
        input.enabled === 0 ? 0 : 1,
        Math.max(0, Number(input.vip_fee_cut || 0)),
        Math.max(0, Number(input.vip_tax_cut || 0)),
        Math.max(0, Number(input.vip_short_cap_add || 0)),
        Math.max(0, Number(input.vip_duration_hours || 0)),
        Math.max(0, Math.trunc(Number(input.vip_max_uses || 0))),
        itemId,
        guildId
      )
      .run();
    await db.prepare('DELETE FROM stock_shop_costs WHERE guild_id = ? AND item_id = ?').bind(guildId, itemId).run();
  } else {
    const res = await db
      .prepare(
        `INSERT INTO stock_shop_items (guild_id, name, item_type, role_id, duration_minutes, jishi_amount, per_user_limit, limit_reset_hours, stock, announce, enabled, vip_fee_cut, vip_tax_cut, vip_short_cap_add, vip_duration_hours, vip_max_uses, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM stock_shop_items WHERE guild_id = ?))`
      )
      .bind(
        guildId,
        input.name,
        input.item_type,
        input.role_id || '',
        input.duration_minutes ?? null,
        Math.max(0, Number(input.jishi_amount || 0)),
        input.per_user_limit ?? null,
        Math.max(0, Math.trunc(Number(input.limit_reset_hours || 0))),
        input.stock ?? null,
        input.announce ? 1 : 0,
        input.enabled === 0 ? 0 : 1,
        Math.max(0, Number(input.vip_fee_cut || 0)),
        Math.max(0, Number(input.vip_tax_cut || 0)),
        Math.max(0, Number(input.vip_short_cap_add || 0)),
        Math.max(0, Number(input.vip_duration_hours || 0)),
        Math.max(0, Math.trunc(Number(input.vip_max_uses || 0))),
        guildId
      )
      .run();
    itemId = Number((res.meta as { last_row_id?: number }).last_row_id ?? 0);
  }
  for (const c of costs) {
    await db.prepare('INSERT INTO stock_shop_costs (guild_id, item_id, symbol, quantity) VALUES (?, ?, ?, ?)').bind(guildId, itemId, c.symbol, Math.max(1, Math.trunc(c.quantity))).run();
  }
  return itemId;
}

export async function deleteStockShopItem(db: D1Database, guildId: string, id: number): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM stock_shop_costs WHERE guild_id = ? AND item_id = ?').bind(guildId, id),
    db.prepare('DELETE FROM stock_shop_items WHERE guild_id = ? AND id = ?').bind(guildId, id),
  ]);
}

async function countPurchases(db: D1Database, guildId: string, userId: string, itemId: number, resetHours: number): Promise<number> {
  if (resetHours > 0) {
    // 整点小时块计时：购买按所在整点小时归块，保留当前块及之前 N-1 个整点小时块。
    const hours = Math.max(1, Math.floor(resetHours));
    const row = await db
      .prepare("SELECT COUNT(*) AS n FROM stock_shop_purchases WHERE guild_id = ? AND user_id = ? AND item_id = ? AND CAST(strftime('%s', created_at) AS INTEGER) / 3600 >= CAST(strftime('%s', 'now') AS INTEGER) / 3600 - ?")
      .bind(guildId, userId, itemId, hours - 1)
      .first<{ n: number }>();
    return Number(row?.n ?? 0);
  }
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM stock_shop_purchases WHERE guild_id = ? AND user_id = ? AND item_id = ?')
    .bind(guildId, userId, itemId)
    .first<{ n: number }>();
  return Number(row?.n ?? 0);
}

export interface StockShopPurchaseResult {
  ok: boolean;
  message: string;
  announce?: string | null;
  wardrobeRole?: string | null;
}

/** 用股票份购买一件商品：扣份额 → 发身份组 / 发鸡屎 */
export async function purchaseStockShopItem(env: Env, guildId: string, userId: string, itemId: number): Promise<StockShopPurchaseResult> {
  const all = await listStockShopItems(env.DB, guildId, false);
  const item = all.find((x) => Number(x.id) === Number(itemId));
  if (!item || !item.enabled) return { ok: false, message: '商品不存在或已下架' };
  if (!item.costs.length) return { ok: false, message: '该商品还没配置消耗的股票' };
  if (item.per_user_limit != null) {
    const cnt = await countPurchases(env.DB, guildId, userId, itemId, Number(item.limit_reset_hours || 0));
    if (cnt >= item.per_user_limit) {
      const resetText = item.limit_reset_hours > 0 ? `（每 ${item.limit_reset_hours} 小时刷新）` : '（终身）';
      return { ok: false, message: `你已达该商品每人限购上限（${item.per_user_limit}）${resetText}` };
    }
  }

  // 份额校验
  const holdings = (await getUserStockPositions(env, guildId, userId)).long;
  const missing: string[] = [];
  for (const c of item.costs) {
    const have = holdings.get(c.symbol) ?? 0;
    if (have < c.quantity) {
      const name = stockShopSymbolName(c.symbol, await getSymbolName(env.DB, guildId, c.symbol));
      missing.push(`${name} 需 ${c.quantity} 股，你有 ${have} 股`);
    }
  }
  if (missing.length) return { ok: false, message: `股票不足：\n· ${missing.join('\n· ')}` };

  // 扣份额（逐个原子扣，失败就回滚已扣的）
  const done: StockShopCost[] = [];
  for (const c of item.costs) {
    const r = await env.DB
      .prepare('UPDATE stock_holdings SET quantity = quantity - ?, updated_at = datetime(\'now\') WHERE guild_id = ? AND user_id = ? AND symbol = ? AND quantity >= ?')
      .bind(c.quantity, guildId, userId, c.symbol, c.quantity)
      .run();
    if (((r.meta as { changes?: number }).changes ?? 0) === 0) {
      for (const d of done) {
        await env.DB
          .prepare("UPDATE stock_holdings SET quantity = quantity + ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND symbol = ?")
          .bind(d.quantity, guildId, userId, d.symbol)
          .run();
      }
      const name = stockShopSymbolName(c.symbol, await getSymbolName(env.DB, guildId, c.symbol));
      return { ok: false, message: `股票不足：${name} 需 ${c.quantity} 股` };
    }
    done.push(c);
  }

  const rollbackShares = async () => {
    for (const d of done) {
      await env.DB
        .prepare("UPDATE stock_holdings SET quantity = quantity + ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND symbol = ?")
        .bind(d.quantity, guildId, userId, d.symbol)
        .run();
    }
  };

  // 库存
  let stockTaken = false;
  if (item.stock != null) {
    const s = await env.DB
      .prepare("UPDATE stock_shop_items SET stock = stock - 1 WHERE id = ? AND guild_id = ? AND (stock IS NULL OR stock >= 1)")
      .bind(itemId, guildId)
      .run();
    if (((s.meta as { changes?: number }).changes ?? 0) === 0) {
      await rollbackShares();
      return { ok: false, message: '库存不足，已退还股票' };
    }
    stockTaken = true;
  }

  const costDetail = item.costs.map((c) => `${c.symbol}x${c.quantity}`).join(',');
  const rec = await env.DB
    .prepare("INSERT INTO stock_shop_purchases (guild_id, user_id, item_id, cost_detail, status) VALUES (?, ?, ?, ?, 'PROCESSING')")
    .bind(guildId, userId, itemId, costDetail)
    .run();
  const recId = Number((rec.meta as { last_row_id?: number }).last_row_id ?? 0);

  const fail = async (reason: string, extra: string): Promise<StockShopPurchaseResult> => {
    await env.DB.prepare("UPDATE stock_shop_purchases SET status = 'FAILED' WHERE id = ?").bind(recId).run();
    if (stockTaken) await env.DB.prepare('UPDATE stock_shop_items SET stock = stock + 1 WHERE id = ? AND guild_id = ? AND stock IS NOT NULL').bind(itemId, guildId).run();
    await rollbackShares();
    return { ok: false, message: `${extra}，已退还股票（${reason}）` };
  };

  if (item.item_type === 'VIP') {
    try {
      const hours = Math.max(0, Number(item.vip_duration_hours || 0));
      const maxUses = Math.max(0, Math.trunc(Number(item.vip_max_uses || 0)));
      let expiresAt: string | null = null;
      if (hours > 0) {
        expiresAt = new Date(Date.now() + hours * 3600_000).toISOString().slice(0, 19).replace('T', ' ');
      }
      const usesLeft = maxUses > 0 ? maxUses : null;
      await env.DB
        .prepare(
          "INSERT INTO stock_vip_cards (guild_id, user_id, item_id, name, fee_cut, tax_cut, short_cap_add, expires_at, uses_left, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')"
        )
        .bind(
          guildId,
          userId,
          itemId,
          item.name,
          Math.max(0, Number(item.vip_fee_cut || 0)),
          Math.max(0, Number(item.vip_tax_cut || 0)),
          Math.max(0, Number(item.vip_short_cap_add || 0)),
          expiresAt,
          usesLeft
        )
        .run();
      await env.DB.prepare("UPDATE stock_shop_purchases SET status = 'DONE' WHERE id = ?").bind(recId).run();
      const effectText = vipEffectParts(item).join('、');
      const limitText = vipLimitText(item);
      const msg = `购买成功：「${item.name}」→ ${effectText}（${limitText}）`;
      return { ok: true, message: msg, announce: null };
    } catch (e) {
      console.error('[stockshop] vip grant error', e);
      return fail('发放 VIP 卡失败', `购买「${item.name}」失败`);
    }
  }

  if (item.item_type === 'JISHI') {
    const amount = Math.max(0, Number(item.jishi_amount || 0));
    try {
      const left = await addChickenShit(env, guildId, userId, amount);
      await env.DB.prepare("UPDATE stock_shop_purchases SET status = 'DONE' WHERE id = ?").bind(recId).run();
      const msg = `兑换成功：「${item.name}」→ ${formatJin(amount)} 斤鸡屎（当前 ${formatJin(left)} 斤）`;
      return { ok: true, message: msg, announce: item.announce ? `<@${userId}> 用 ${item.costs.map((c) => `${c.quantity} 股 ${c.symbol}`).join(' + ')} 兑换了「${item.name}」` : null };
    } catch (e) {
      console.error('[stockshop] jishi grant error', e);
      return fail('发放鸡屎失败', `兑换「${item.name}」失败`);
    }
  }

  // ROLE
  if (!item.role_id) return fail('商品未配置身份组', `购买「${item.name}」失败`);
  let ok = false;
  let extended = false;
  try {
    const w = await addOrExtendWardrobe(env, guildId, userId, item.role_id, item.name, 'STOCK_SHOP', item.duration_minutes);
    extended = w.extended;
    ok = true;
  } catch (e) {
    console.error('[stockshop] wardrobe error', e);
  }
  if (!ok) return fail('放入荣誉柜失败', `购买「${item.name}」失败`);
  await env.DB.prepare("UPDATE stock_shop_purchases SET status = 'DONE' WHERE id = ?").bind(recId).run();
  const durText = item.duration_minutes == null ? '永久' : `${Math.round((item.duration_minutes / 60) * 10) / 10} 小时`;
  const announce = `恭喜 <@${userId}> 用股票兑换了「${item.name}」！奖励身份组：${durText}${extended ? '（已叠加时长）' : ''}（已放入荣誉柜）。`;
  return { ok: true, message: `${announce} 用 /荣誉柜 穿戴。`, announce: item.announce ? announce : null, wardrobeRole: item.role_id };
}
