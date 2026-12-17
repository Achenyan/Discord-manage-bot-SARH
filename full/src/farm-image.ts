/**
 * FS农场 · 农场图片动态合成
 * 在土地底图上，按照 FARM_SLOT_POINTS 的 12 个兴趣点，把当前种植的作物阶段从雪碧图叠加到对应位置。
 * 不依赖 canvas：纯 TS 的 PNG 解码/合成/编码（RGBA 8bit，非交错），可在 Cloudflare Workers 运行。
 */
import type { Env } from './types';
import {
  FARM_LANDS,
  FARM_SLOT_POINTS,
  getFarmLand,
  getFarmPlayer,
  listFarmPlots,
  listFarmCrops,
  listFarmGiants,
  getFarmGrowth,
  parseFarmWaterTimes,
  parseFarmSunEvents,
  parseFarmFertBoostEvents,
  type FarmCrop,
  type FarmLandDef,
  type FarmPlot,
  type FarmSlotPoint,
} from './farm';

const SHEET_COLS = 5;
const SHEET_ROWS = 4;
const SPRITE_SIZE = 128;
const GIANT_SHEET_COLS = 4;
const GIANT_SPRITE_SIZE = 256;
const GIANT_PIT_SHEET_COLS = 3;
/** 土地底图的 2×2 地块区域：每格 224×184（4 列 × 3 行，外边界 x=64 / y=92 起），大坑图拉伸到 448×368 后四角对齐地块边角 */
const GIANT_CELL_WIDTH = 224;
const GIANT_CELL_HEIGHT = 184;
const GIANT_PIT_DRAW_WIDTH = GIANT_CELL_WIDTH * 2;
const GIANT_PIT_DRAW_HEIGHT = GIANT_CELL_HEIGHT * 2;
/** 大坑雪碧图列顺序：黄土地 / 红土地 / 黑土地 */
const GIANT_PIT_COL: Record<string, number> = { yellow_land: 0, red_land: 1, black_land: 2 };

/** 作物名 → 雪碧图行号（当前 4 种作物：行 0 小麦 / 1 西瓜 / 2 番茄 / 3 大白菜） */
const CROP_SPRITE_ROW: Record<string, number> = {
  '小麦': 0,
  '西瓜': 1,
  '番茄': 2,
  '大白菜': 3,
};

export interface DecodedPng {
  width: number;
  height: number;
  data: Uint8Array; // RGBA
}

function bytesStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

async function zlibInflate(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = bytesStream(bytes).pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function zlibDeflate(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = bytesStream(bytes).pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function readU32(bytes: Uint8Array, off: number): number {
  return ((bytes[off] << 24) | (bytes[off + 1] << 16) | (bytes[off + 2] << 8) | bytes[off + 3]) >>> 0;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Uint8Array(len);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/** 解码 RGBA 8bit 非交错 PNG（本项目的土地图 / 雪碧图均为此格式） */
export async function decodePng(bytes: Uint8Array): Promise<DecodedPng> {
  if (bytes.length < 8 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) throw new Error('不是有效的 PNG');
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idats: Uint8Array[] = [];
  let pos = 8;
  while (pos + 12 <= bytes.length) {
    const len = readU32(bytes, pos);
    const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
    const data = bytes.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = readU32(data, 0);
      height = readU32(data, 4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }
  if (!width || !height) throw new Error('PNG 缺少 IHDR');
  if (bitDepth !== 8 || colorType !== 6 || interlace !== 0) throw new Error('仅支持 RGBA 8bit 非交错 PNG');
  const raw = await zlibInflate(concatBytes(idats));
  const bpp = 4;
  const stride = width * bpp;
  if (raw.length < (stride + 1) * height) throw new Error('PNG 数据长度异常');
  const out = new Uint8Array(stride * height);
  let rp = 0;
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[rp++];
    const row = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const rb = raw[rp++];
      const a = x >= bpp ? row[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v: number;
      if (filter === 0) v = rb;
      else if (filter === 1) v = rb + a;
      else if (filter === 2) v = rb + b;
      else if (filter === 3) v = rb + ((a + b) >> 1);
      else if (filter === 4) v = rb + paeth(a, b, c);
      else throw new Error('PNG 未知 filter: ' + filter);
      row[x] = v & 0xff;
    }
    prev = row;
  }
  return { width, height, data: out };
}

let crcTableCache: Uint32Array | null = null;
function crc32(bytes: Uint8Array): number {
  if (!crcTableCache) {
    crcTableCache = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      crcTableCache[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = crcTableCache[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

/** 编码 RGBA 8bit 非交错 PNG（每行 filter 0 + deflate） */
export async function encodePng(width: number, height: number, data: Uint8Array): Promise<Uint8Array> {
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    raw.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const comp = await zlibDeflate(raw);
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width, false);
  dv.setUint32(4, height, false);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return concatBytes([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', comp), pngChunk('IEND', new Uint8Array(0))]);
}

/** 把雪碧图里 (col,row) 的 128×128 格子带透明度叠加到底图的 (left,top) 位置 */
function blitSprite(dst: DecodedPng, sheet: DecodedPng, col: number, row: number, left: number, top: number): void {
  const sx0 = col * SPRITE_SIZE, sy0 = row * SPRITE_SIZE;
  const dw = dst.width, dh = dst.height;
  const dd = dst.data, sd = sheet.data;
  for (let y = 0; y < SPRITE_SIZE; y++) {
    const dy = top + y;
    if (dy < 0 || dy >= dh) continue;
    for (let x = 0; x < SPRITE_SIZE; x++) {
      const dx = left + x;
      if (dx < 0 || dx >= dw) continue;
      const si = ((sy0 + y) * sheet.width + (sx0 + x)) * 4;
      const a = sd[si + 3];
      if (a === 0) continue;
      const di = (dy * dw + dx) * 4;
      if (a === 255) {
        dd[di] = sd[si]; dd[di + 1] = sd[si + 1]; dd[di + 2] = sd[si + 2]; dd[di + 3] = 255;
      } else {
        const af = a / 255, ia = 1 - af;
        dd[di] = Math.round(sd[si] * af + dd[di] * ia);
        dd[di + 1] = Math.round(sd[si + 1] * af + dd[di + 1] * ia);
        dd[di + 2] = Math.round(sd[si + 2] * af + dd[di + 2] * ia);
        dd[di + 3] = Math.round(a + dd[di + 3] * ia);
      }
    }
  }
}

/** 叠加巨大化作物雪碧图（256×256，4 列×1 行：小麦/西瓜/番茄/大白菜） */
function blitGiantSprite(dst: DecodedPng, sheet: DecodedPng, col: number, left: number, top: number): void {
  const sx0 = col * GIANT_SPRITE_SIZE, sy0 = 0;
  const dw = dst.width, dh = dst.height;
  const dd = dst.data, sd = sheet.data;
  for (let y = 0; y < GIANT_SPRITE_SIZE; y++) {
    const dy = top + y;
    if (dy < 0 || dy >= dh) continue;
    for (let x = 0; x < GIANT_SPRITE_SIZE; x++) {
      const dx = left + x;
      if (dx < 0 || dx >= dw) continue;
      const si = ((sy0 + y) * sheet.width + (sx0 + x)) * 4;
      const a = sd[si + 3];
      if (a === 0) continue;
      const di = (dy * dw + dx) * 4;
      if (a === 255) {
        dd[di] = sd[si]; dd[di + 1] = sd[si + 1]; dd[di + 2] = sd[si + 2]; dd[di + 3] = 255;
      } else {
        const af = a / 255, ia = 1 - af;
        dd[di] = Math.round(sd[si] * af + dd[di] * ia);
        dd[di + 1] = Math.round(sd[si + 1] * af + dd[di + 1] * ia);
        dd[di + 2] = Math.round(sd[si + 2] * af + dd[di + 2] * ia);
        dd[di + 3] = Math.round(a + dd[di + 3] * ia);
      }
    }
  }
}

/** 将巨大化大坑格（256×256）按最近邻缩放到目标宽高，四角对齐 2×2 地块边角 */
function blitGiantPitSprite(dst: DecodedPng, sheet: DecodedPng, col: number, left: number, top: number, drawW: number, drawH: number): void {
  const sx0 = col * GIANT_SPRITE_SIZE, sy0 = 0;
  const dw = dst.width, dh = dst.height;
  const dd = dst.data, sd = sheet.data;
  for (let y = 0; y < drawH; y++) {
    const dy = top + y;
    if (dy < 0 || dy >= dh) continue;
    const sy = Math.min(GIANT_SPRITE_SIZE - 1, Math.floor((y * GIANT_SPRITE_SIZE) / drawH));
    for (let x = 0; x < drawW; x++) {
      const dx = left + x;
      if (dx < 0 || dx >= dw) continue;
      const sx = Math.min(GIANT_SPRITE_SIZE - 1, Math.floor((x * GIANT_SPRITE_SIZE) / drawW));
      const si = ((sy0 + sy) * sheet.width + (sx0 + sx)) * 4;
      const a = sd[si + 3];
      if (a === 0) continue;
      const di = (dy * dw + dx) * 4;
      if (a === 255) {
        dd[di] = sd[si]; dd[di + 1] = sd[si + 1]; dd[di + 2] = sd[si + 2]; dd[di + 3] = 255;
      } else {
        const af = a / 255, ia = 1 - af;
        dd[di] = Math.round(sd[si] * af + dd[di] * ia);
        dd[di + 1] = Math.round(sd[si + 1] * af + dd[di + 1] * ia);
        dd[di + 2] = Math.round(sd[si + 2] * af + dd[di + 2] * ia);
        dd[di + 3] = Math.round(a + dd[di + 3] * ia);
      }
    }
  }
}

async function fetchAsset(env: Env, path: string): Promise<Uint8Array> {
  const origin = (env.ORIGIN ?? 'https://fs.achenyan.xyz').replace(/\/$/, '');
  const res = await env.ASSETS.fetch(new Request(new URL(path, origin).toString()));
  if (!res.ok) throw new Error(`读取静态资源失败：${path} (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

/** 合成某位玩家当前农场图片：土地底图 + 已种植作物的当前生长阶段 */
export async function composeFarmImage(env: Env, land: FarmLandDef, plots: FarmPlot[], crops: FarmCrop[], nowMs: number = Date.now(), goldGiantIds: Set<number> = new Set(), gigantamaxIds: Set<number> = new Set()): Promise<Uint8Array> {
  const [baseBytes, sheetBytes, giantSheetBytes, giantPitSheetBytes, goldenGiantSheetBytes] = await Promise.all([
    fetchAsset(env, land.image),
    fetchAsset(env, '/farm/plants_spritesheet.png'),
    fetchAsset(env, '/farm/giants_spritesheet.png'),
    fetchAsset(env, '/farm/giant_pits_spritesheet.png'),
    fetchAsset(env, '/farm/golden_giants_spritesheet.png'),
  ]);
  const base = await decodePng(baseBytes);
  const sheet = await decodePng(sheetBytes);
  const giantSheet = await decodePng(giantSheetBytes);
  const giantPitSheet = await decodePng(giantPitSheetBytes);
  const goldenGiantSheet = await decodePng(goldenGiantSheetBytes);
  const gmaxCropFiles: Record<number, string> = { 0: 'wheat', 1: 'watermelon', 2: 'tomato', 3: 'cabbage' };
  let gmaxPit: DecodedPng | null = null;
  const gmaxCrops = new Map<number, DecodedPng>();
  if (gigantamaxIds.size > 0) {
    const pitColor = String(land.key || 'yellow_land').replace('_land', '');
    const [pitBytes, ...cropBytes] = await Promise.all([
      fetchAsset(env, `/farm/gigantamax/gigantamax_super_pit_${pitColor}_land.png`),
      ...[0, 1, 2, 3].map((i) => fetchAsset(env, `/farm/gigantamax/gigantamax_${gmaxCropFiles[i]}.png`)),
    ]);
    gmaxPit = await decodePng(pitBytes);
    for (let i = 0; i < 4; i++) gmaxCrops.set(i, await decodePng(cropBytes[i]));
  }
  if (base.width !== 1024 || base.height !== 720) throw new Error('土地底图尺寸不是 1024×720');
  if (sheet.width !== SHEET_COLS * SPRITE_SIZE || sheet.height !== SHEET_ROWS * SPRITE_SIZE) throw new Error('作物雪碧图尺寸不是 640×512');
  if (giantSheet.width !== GIANT_SHEET_COLS * GIANT_SPRITE_SIZE || giantSheet.height !== GIANT_SPRITE_SIZE) throw new Error('巨大化作物雪碧图尺寸不是 1024×256');
  if (giantPitSheet.width !== GIANT_PIT_SHEET_COLS * GIANT_SPRITE_SIZE || giantPitSheet.height !== GIANT_SPRITE_SIZE) throw new Error('巨大化大坑雪碧图尺寸不是 768×256');
  if (goldenGiantSheet.width !== GIANT_SHEET_COLS * GIANT_SPRITE_SIZE || goldenGiantSheet.height !== GIANT_SPRITE_SIZE) throw new Error('金巨大化作物雪碧图尺寸不是 1024×256');
  const cropById = new Map<number, FarmCrop>();
  for (const c of crops) cropById.set(Number(c.id), c);
  for (const p of plots) {
    if (Number(p.giant_id) > 0) continue; // 巨大化作物四格合并后统一按巨大化贴图绘制
    if (Number(p.weather_destroyed) === 1 || Number(p.dry_withered) === 1) continue; // 被暴雨摧毁或干涸枯死的植物不显示为正常作物
    const slot = Number(p.slot);
    const pt = FARM_SLOT_POINTS.find((x) => x.slot === slot);
    if (!pt) continue;
    const crop = cropById.get(Number(p.crop_id));
    if (!crop) continue;
    const row = CROP_SPRITE_ROW[String(crop.name || '').trim()];
    if (row == null) continue;
    const g = getFarmGrowth(crop, p.planted_at, nowMs, land.growthSpeedMultiplier, {
      waterTimes: parseFarmWaterTimes(p.water_times),
      needsWater: land.needsWater,
      sunnyEvents: parseFarmSunEvents(p.weather_sun_events),
      forceFruiting: Number(p.force_fruiting) === 1,
      fertEvents: parseFarmFertBoostEvents(p.fert_boost_events), floweringResetAt: Number(p.flowering_reset_at) || undefined,
    });
    // 种子阶段在雪碧图第 0 列；种下后从幼苗期开始，幼苗/生长期/花期/结果期 = 第 1/2/3/4 列
    const col = g.stageIndex + 1;
    if (col < 0 || col >= SHEET_COLS) continue;
    // 雪碧图格子内容底边贴着 128×128 底部：让格子底部对齐窝槽底沿（槽中心下 60px），水平居中
    blitSprite(base, sheet, col, row, pt.x - SPRITE_SIZE / 2, pt.y + 60 - SPRITE_SIZE);
  }
  // 按巨大化组绘制一张 256×256 大图，覆盖相邻 2×2 四格区域
  const giantIds = new Set<number>();
  for (const p of plots) if (Number(p.giant_id) > 0) giantIds.add(Number(p.giant_id));
  for (const gid of giantIds) {
    if (gigantamaxIds.has(gid)) continue;
    const members = plots.filter((p) => Number(p.giant_id) === gid);
    if (members.length < 4) continue;
    const crop = cropById.get(Number(members[0].crop_id));
    if (!crop) continue;
    const idx = CROP_SPRITE_ROW[String(crop.name || '').trim()];
    if (idx == null || idx < 0 || idx >= GIANT_SHEET_COLS) continue;
    const rows = members.map((p) => Math.floor(Number(p.slot) / 4));
    const cols = members.map((p) => Number(p.slot) % 4);
    const minR = Math.min(...rows), minC = Math.min(...cols);
    const pt = FARM_SLOT_POINTS.find((x) => x.slot === minR * 4 + minC);
    if (!pt) continue;
    // 巨大化作物图水平居中；整体上移，让作物图自带的土堆落在大坑内部而不是压在下沿
    const left = pt.x + 112 - GIANT_SPRITE_SIZE / 2;
    const top = pt.y - 62;
    // 先铺对应土地的大坑图（缩放到 448×368，四角对齐 2×2 地块边角，覆盖原四格大坑）；再叠上巨大化作物的 256×256 贴图
    const pitCol = GIANT_PIT_COL[String(land.key || '')] ?? 0;
    const pitLeft = pt.x - GIANT_CELL_WIDTH / 2;
    const pitTop = pt.y - GIANT_CELL_HEIGHT / 2;
    blitGiantPitSprite(base, giantPitSheet, pitCol, pitLeft, pitTop, GIANT_PIT_DRAW_WIDTH, GIANT_PIT_DRAW_HEIGHT);
    blitGiantSprite(base, goldGiantIds.has(gid) ? goldenGiantSheet : giantSheet, idx, left, top);
  }
  // 极巨化九宫格：先以超大概率图覆盖3×3区域的小坑，再叠极巨化作物；与网页审稿稿参数一致。
  if (gmaxPit) {
    for (const gid of gigantamaxIds) {
      const members = plots.filter((p) => Number(p.giant_id) === gid);
      if (members.length !== 9) continue;
      const crop = cropById.get(Number(members[0].crop_id));
      const idx = crop ? CROP_SPRITE_ROW[String(crop.name || '').trim()] : undefined;
      if (idx == null || !gmaxCrops.has(idx)) continue;
      const pts = members.map((p) => FARM_SLOT_POINTS.find((x) => x.slot === Number(p.slot))).filter(Boolean) as FarmSlotPoint[];
      if (pts.length !== 9) continue;
      const cx = (Math.min(...pts.map((p) => p.x)) + Math.max(...pts.map((p) => p.x))) / 2;
      const cy = (Math.min(...pts.map((p) => p.y)) + Math.max(...pts.map((p) => p.y))) / 2;
      blitGiantPitSprite(base, gmaxPit, 0, Math.round(cx - 384), Math.round(cy - 315), 768, 630);
      blitGiantPitSprite(base, gmaxCrops.get(idx)!, 0, Math.round(cx - 192), Math.round(cy - 212), 384, 384);
    }
  }
  return encodePng(base.width, base.height, base.data);
}

/** GET /api/farm/image?u=<discord user id>&v=<version> —— 动态返回该玩家农场合成图 */
export async function handleFarmImage(request: Request, env: Env): Promise<Response> {
  try {
    const url = new URL(request.url);
    const userId = String(url.searchParams.get('u') || '').trim();
    const gid = String(env.GUILD_ID || '').trim();
    if (!/^\d{5,25}$/.test(userId) || !gid) return new Response('Not Found', { status: 404 });
    const player = await getFarmPlayer(env.DB, gid, userId);
    if (!player) return new Response('Not Found', { status: 404 });
    const land = getFarmLand(player.land) || FARM_LANDS[0];
    const [plots, crops, giants] = await Promise.all([listFarmPlots(env.DB, gid, userId), listFarmCrops(env.DB, gid), listFarmGiants(env.DB, gid, userId)]);
    const goldGiantIds = new Set<number>(giants.filter((g) => Number(g.is_gold) === 1).map((g) => Number(g.id)));
    const renderNow = Number(player.offline_mode) === 1 && Number(player.offline_started_at) > 0 ? Number(player.offline_started_at) : Date.now();
    const gigantamaxIds = new Set<number>(giants.filter((g) => Number(g.is_gigantamax) === 1).map((g) => Number(g.id)));
    const png = await composeFarmImage(env, land, plots, crops, renderNow, goldGiantIds, gigantamaxIds);
    return new Response(png as unknown as BodyInit, {
      headers: {
        'Content-Type': 'image/png',
        'Cache-Control': 'public, max-age=60',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch (e) {
    console.error('[farm] image compose error', e);
    return new Response('Internal Server Error', { status: 500 });
  }
}
