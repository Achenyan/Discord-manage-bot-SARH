/**
 * 极简折线图 PNG 渲染器（无第三方依赖）
 *
 * 设计目标：给 Discord embed 提供 10 点以内的简易走势图。
 * Discord 的 embed.image 不支持 SVG，只吃 PNG/JPG/GIF/WEBP，
 * 所以这里直接按坐标画像素，再用 CompressionStream('deflate') 产出 PNG。
 *
 * 只用 erasable TS 语法，方便 Node 24 直接跑（本地预览）与 Workers 共用。
 */

export type ChartPoint = { seq: number; value: number };

export type ChartOptions = {
  width?: number;
  height?: number;
  /** 地平线（基准价），画虚线；不传则不画 */
  horizon?: number;
  /** 上涨颜色（红），默认 #ed4245 */
  upColor?: [number, number, number];
  /** 下跌颜色（绿），默认 #3fb950 */
  downColor?: [number, number, number];
  bgColor?: [number, number, number];
  padding?: number;
  /** 数字标注：none 不标；key 只标最高/最低/最新；all 每个点都标 */
  labels?: 'none' | 'key' | 'all';
  /** 标注字号（点阵放大倍数），默认 1（整数位固定 2 倍） */
  labelScale?: number;
  labelColor?: [number, number, number];
  /** 强制把基准价纳入 Y 轴（即使离数据很远，会压低折线幅度） */
  horizonForce?: boolean;
  /** 首点前一个点的数值（用于判断首点涨跌/持平；不传则用下一段方向代替） */
  prevValue?: number;
  /** 每个点是否画标识圆点（涨红 / 跌绿 / 平白） */
  pointDots?: boolean;
  /** 平盘点颜色，默认 #e6e7ea */
  flatColor?: [number, number, number];
  /** 右下角时间戳文本（如 "12-14 03:30"），只支持 0-9 . - + 和空格 */
  stamp?: string | null;
  stampColor?: [number, number, number];
};

type Rgb = [number, number, number];

const DEFAULT_BG: Rgb = [0x2b, 0x2d, 0x31];
const DEFAULT_UP: Rgb = [0xed, 0x42, 0x45];
const DEFAULT_DOWN: Rgb = [0x3f, 0xb9, 0x50];
const GRID: Rgb = [0x4e, 0x50, 0x58];
const BORDER: Rgb = [0x1e, 0x1f, 0x22];

/* ---------------- 位图 ---------------- */

type Bitmap = { w: number; h: number; data: Uint8Array };

function createBitmap(w: number, h: number, bg: Rgb): Bitmap {
  const data = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    data[i * 3] = bg[0];
    data[i * 3 + 1] = bg[1];
    data[i * 3 + 2] = bg[2];
  }
  return { w, h, data };
}

function setPixel(bmp: Bitmap, x: number, y: number, c: Rgb): void {
  const px = Math.round(x);
  const py = Math.round(y);
  if (px < 0 || py < 0 || px >= bmp.w || py >= bmp.h) return;
  const i = (py * bmp.w + px) * 3;
  bmp.data[i] = c[0];
  bmp.data[i + 1] = c[1];
  bmp.data[i + 2] = c[2];
}

function dot(bmp: Bitmap, x: number, y: number, r: number, c: Rgb): void {
  const cx = Math.round(x);
  const cy = Math.round(y);
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy <= r * r + r * 0.75) setPixel(bmp, cx + dx, cy + dy, c);
    }
  }
}

/** 画一条粗线（用正方形笔刷，够用且快） */
function line(bmp: Bitmap, x0: number, y0: number, x1: number, y1: number, c: Rgb, thick = 2): void {
  let ax = Math.round(x0);
  let ay = Math.round(y0);
  const bx = Math.round(x1);
  const by = Math.round(y1);
  const dx = Math.abs(bx - ax);
  const dy = Math.abs(by - ay);
  const sx = ax < bx ? 1 : -1;
  const sy = ay < by ? 1 : -1;
  let err = dx - dy;
  const half = Math.max(0, Math.floor(thick / 2));
  for (;;) {
    for (let oy = -half; oy < thick - half; oy++) {
      for (let ox = -half; ox < thick - half; ox++) setPixel(bmp, ax + ox, ay + oy, c);
    }
    if (ax === bx && ay === by) break;
    const e2 = err * 2;
    if (e2 > -dy) {
      err -= dy;
      ax += sx;
    }
    if (e2 < dx) {
      err += dx;
      ay += sy;
    }
  }
}

/** 虚线横线 */
function dashedH(bmp: Bitmap, x0: number, x1: number, y: number, c: Rgb): void {
  for (let x = Math.round(x0); x <= Math.round(x1); x++) {
    if (Math.floor((x - x0) / 4) % 2 === 0) setPixel(bmp, x, Math.round(y), c);
  }
}

function rect(bmp: Bitmap, x0: number, y0: number, x1: number, y1: number, c: Rgb): void {
  for (let y = Math.round(y0); y <= Math.round(y1); y++) {
    for (let x = Math.round(x0); x <= Math.round(x1); x++) setPixel(bmp, x, y, c);
  }
}

/* ---------------- 5x7 点阵字（只含数字与小数点、正负号） ---------------- */

const FONT: Record<string, string[]> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11111', '00010', '00100', '00010', '00001', '10001', '01110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ':': ['00000', '01100', '01100', '00000', '01100', '01100', '00000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
};

function textWidth(text: string, scale: number): number {
  let w = 0;
  for (const ch of text) w += (ch === ' ' ? 3 : 5) * scale + scale; // 字符间距 1*scale
  return Math.max(0, w - scale);
}

function drawText(bmp: Bitmap, x: number, y: number, text: string, c: Rgb, scale = 1): void {
  let cx = Math.round(x);
  for (const ch of text) {
    if (ch === ' ') {
      cx += 4 * scale;
      continue;
    }
    const glyph = FONT[ch];
    if (!glyph) {
      cx += 6 * scale;
      continue;
    }
    for (let row = 0; row < 7; row++) {
      const line = glyph[row];
      for (let col = 0; col < 5; col++) {
        if (line[col] !== '1') continue;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            setPixel(bmp, cx + col * scale + sx, Math.round(y) + row * scale + sy, c);
          }
        }
      }
    }
    cx += 6 * scale;
  }
}

/** 数值转标签文本：最多两位小数并去掉多余的 0 */
function valueLabel(v: number): string {
  const n = Math.round(Number(v) * 100) / 100;
  return String(n);
}

/** 整数部分与小数部分用不同字号绘制，返回占位矩形 */
function drawMixedLabel(
  bmp: Bitmap,
  x: number,
  y: number,
  intText: string,
  fracText: string,
  intScale: number,
  fracScale: number,
  color: Rgb,
  bg: Rgb
): { w: number; h: number } {
  const h = 7 * intScale;
  const intW = textWidth(intText, intScale);
  const fracStr = fracText ? "." + fracText : "";
  const fracW = fracStr ? textWidth(fracStr, fracScale) : 0;
  const totalW = intW + (fracW ? 1 + fracW : 0);
  rect(bmp, x - 1, y - 1, x + totalW, y + h, bg);
  drawText(bmp, x, y, intText, color, intScale);
  if (fracStr) drawText(bmp, x + intW + 1, y + h - 7 * fracScale, fracStr, color, fracScale);
  return { w: totalW, h };
}

/** 数值拆成整数部分与小数部分（小数最多两位，去掉末尾 0） */
function splitValue(v: number): { intText: string; fracText: string } {
  const n = Math.round(Number(v) * 100) / 100;
  const fixed = n.toFixed(2);
  const dot = fixed.indexOf(".");
  const intText = dot >= 0 ? fixed.slice(0, dot) : fixed;
  let fracText = dot >= 0 ? fixed.slice(dot + 1) : "";
  fracText = fracText.replace(/0+$/, "");
  return { intText, fracText };
}

type Rect = { x0: number; y0: number; x1: number; y1: number };

function rectHitsPoints(r: Rect, pts: { x: number; y: number }[], pad = 1): boolean {
  for (const p of pts) {
    if (p.x >= r.x0 - pad && p.x <= r.x1 + pad && p.y >= r.y0 - pad && p.y <= r.y1 + pad) return true;
  }
  return false;
}

function rectHitsRect(a: Rect, b: Rect, pad = 2): boolean {
  return !(a.x1 + pad < b.x0 || b.x1 + pad < a.x0 || a.y1 + pad < b.y0 || b.y1 + pad < a.y0);
}
/* ---------------- PNG 编码 ---------------- */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function u32(n: number): Uint8Array {
  return new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
}

function concat(parts: Uint8Array[]): Uint8Array {
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Uint8Array(len);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = new Uint8Array([type.charCodeAt(0), type.charCodeAt(1), type.charCodeAt(2), type.charCodeAt(3)]);
  const body = concat([typeBytes, data]);
  return concat([u32(data.length), body, u32(crc32(body))]);
}

async function deflateZlib(raw: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate');
  const writer = cs.writable.getWriter();
  void writer.write(raw);
  void writer.close();
  const reader = cs.readable.getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const r = await reader.read();
    if (r.done) break;
    if (r.value) chunks.push(new Uint8Array(r.value as Uint8Array));
  }
  return concat(chunks);
}

export async function encodePng(bmp: Bitmap): Promise<Uint8Array> {
  const { w, h, data } = bmp;
  // 每行：1 字节 filter(0) + w*3 字节 RGB
  const raw = new Uint8Array(h * (1 + w * 3));
  let off = 0;
  for (let y = 0; y < h; y++) {
    raw[off++] = 0;
    raw.set(data.subarray(y * w * 3, (y + 1) * w * 3), off);
    off += w * 3;
  }
  const idat = await deflateZlib(raw);
  const ihdr = concat([
    u32(w),
    u32(h),
    new Uint8Array([8, 2, 0, 0, 0]), // 8bit / truecolor RGB / deflate / no filter / no interlace
  ]);
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return concat([signature, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))]);
}

/* ---------------- 折线图 ---------------- */

export async function renderLineChartPng(points: ChartPoint[], opts: ChartOptions = {}): Promise<Uint8Array> {
  const width = Math.max(120, Math.trunc(opts.width ?? 600));
  const height = Math.max(60, Math.trunc(opts.height ?? 180));
  const pad = Math.max(4, Math.trunc(opts.padding ?? 12));
  const bg = opts.bgColor ?? DEFAULT_BG;
  const up = opts.upColor ?? DEFAULT_UP;
  const down = opts.downColor ?? DEFAULT_DOWN;

  const bmp = createBitmap(width, height, bg);
  // 细边框，深色背景上更容易看清图片边界
  rect(bmp, 0, 0, width - 1, 0, BORDER);
  rect(bmp, 0, height - 1, width - 1, height - 1, BORDER);
  rect(bmp, 0, 0, 0, height - 1, BORDER);
  rect(bmp, width - 1, 0, width - 1, height - 1, BORDER);

  const vals = points.map((p) => Number(p.value)).filter((v) => Number.isFinite(v));
  if (!vals.length) return encodePng(bmp);

  let min = Math.min(...vals);
  let max = Math.max(...vals);
  const dataSpan = Math.max(1e-9, max - min);
  // 地平线离数据太远时忽略（否则会把折线压成一条扁线，比如基准 10、现价 100）
  const horizonRaw = opts.horizon != null && Number.isFinite(opts.horizon) ? Number(opts.horizon) : null;
  const horizon =
    horizonRaw != null &&
    (opts.horizonForce === true || (horizonRaw >= min - dataSpan * 0.25 && horizonRaw <= max + dataSpan * 0.25))
      ? horizonRaw
      : null;
  if (horizon != null) {
    min = Math.min(min, horizon);
    max = Math.max(max, horizon);
  }
  if (max - min < 1e-9) {
    min -= 1;
    max += 1;
  }
  const span = max - min;
  min -= span * 0.12;
  max += span * 0.12;

  const plotW = width - pad * 2;
  const plotH = height - pad * 2;
  const n = points.length;
  const xOf = (i: number) => (n <= 1 ? pad + plotW / 2 : pad + (plotW * i) / (n - 1));
  const yOf = (v: number) => pad + plotH - ((v - min) / (max - min)) * plotH;

  // 地平线（基准价）虚线
  if (horizon != null) {
    const hy = yOf(horizon);
    if (hy >= pad - 1 && hy <= height - pad + 1) dashedH(bmp, pad, width - pad, hy, GRID);
  }

  // 涨跌判定：末点 vs 首点
  const first = Number(points[0].value);
  const last = Number(points[n - 1].value);
  const main: Rgb = last >= first ? up : down;

  for (let i = 1; i < n; i++) {
    const x0 = xOf(i - 1);
    const y0 = yOf(Number(points[i - 1].value));
    const x1 = xOf(i);
    const y1 = yOf(Number(points[i].value));
    const seg: Rgb = Number(points[i].value) >= Number(points[i - 1].value) ? up : down;
    line(bmp, x0, y0, x1, y1, seg, 2);
  }

  // 每个点的标识圆点：比上一点涨=红、跌=绿、持平=白（首点沿用第一段的方向）
  const flat = opts.flatColor ?? [0xe6, 0xe7, 0xea];
  if (opts.pointDots !== false) {
    for (let i = 0; i < n; i++) {
      const v = Number(points[i].value);
      let c: Rgb;
      if (n === 1) c = flat;
      else if (i === 0) {
        const pv = Number.isFinite(Number(opts.prevValue)) ? Number(opts.prevValue) : Number(points[1].value);
        c = pv === v ? flat : v > pv ? up : down;
      }
      else {
        const prev = Number(points[i - 1].value);
        c = v > prev ? up : v < prev ? down : flat;
      }
      const px = xOf(i);
      const py = yOf(v);
      dot(bmp, px, py, 3, bg);
      dot(bmp, px, py, 2, c);
    }
  }

  // 末点标记：实心圆 + 一圈深色描边，缩略图里也能一眼看到最新点
  const ex = xOf(n - 1);
  const ey = yOf(last);
  dot(bmp, ex, ey, 5, bg);
  dot(bmp, ex, ey, 4, main);

  /* -------- 数字标注 -------- */
  const labelMode = opts.labels ?? 'none';
  if (labelMode !== 'none') {
    const lc = opts.labelColor ?? [0xd8, 0xd9, 0xdd];
    const baseScale = Math.max(1, Math.trunc(opts.labelScale ?? 1));
    // 折线采样点：用于判断标注是否压线
    const linePts: { x: number; y: number }[] = [];
    for (let i = 0; i < n; i++) {
      const cx = xOf(i);
      const cy = yOf(Number(points[i].value));
      if (i === 0) {
        linePts.push({ x: cx, y: cy });
        continue;
      }
      const px = xOf(i - 1);
      const py = yOf(Number(points[i - 1].value));
      const steps = Math.max(1, Math.round(Math.hypot(cx - px, cy - py)));
      for (let t = 1; t <= steps; t++) {
        linePts.push({ x: px + ((cx - px) * t) / steps, y: py + ((cy - py) * t) / steps });
      }
    }
    const placedRects: Rect[] = [];

    /** 在候选位置里挑一个既不压线、也不压其它标注的位置 */
    const placeMixed = (idx: number, preferAbove: boolean) => {
      const v = Number(points[idx].value);
      const { intText, fracText } = splitValue(v);
      const intScale = baseScale === 1 ? 2 : baseScale;
      const fracScale = baseScale;
      const intW = textWidth(intText, intScale);
      const fracStr = fracText ? "." + fracText : "";
      const tw = intW + (fracStr ? 1 + textWidth(fracStr, fracScale) : 0);
      const th = 7 * intScale;
      const px = xOf(idx);
      const py = yOf(v);
      const offs = [6, 13, 20, 27, 34];
      const sides = preferAbove ? [true, false] : [false, true];
      for (const above of sides) {
        for (const off of offs) {
          let tx = idx === 0 ? px + 4 : idx === n - 1 ? px - tw - 4 : px - tw / 2;
          tx = Math.max(1, Math.min(width - tw - 1, tx));
          const ty = above ? py - th - off : py + off;
          if (ty < 1 || ty + th > height - 1) continue;
          const r: Rect = { x0: tx, y0: ty, x1: tx + tw, y1: ty + th };
          if (rectHitsPoints(r, linePts, 1)) continue;
          if (placedRects.some((x) => rectHitsRect(r, x, 2))) continue;
          drawMixedLabel(bmp, tx, ty, intText, fracText, intScale, fracScale, lc, bg);
          placedRects.push(r);
          return;
        }
      }
      // 实在放不下：宁可压一点点，也要显示数字
      let tx = Math.max(1, Math.min(width - tw - 1, px - tw / 2));
      let ty = py - th - 6;
      if (ty < 1) ty = py + 6;
      if (ty + th > height - 1) ty = height - 1 - th;
      drawMixedLabel(bmp, tx, ty, intText, fracText, intScale, fracScale, lc, bg);
      placedRects.push({ x0: tx, y0: ty, x1: tx + tw, y1: ty + th });
    };

    const scale = baseScale;
    const th = 7 * scale;
    const placeAt = (idx: number, ty: number, anchorLeft = false, color?: Rgb) => {
      const v = Number(points[idx].value);
      const text = valueLabel(v);
      const tw = textWidth(text, scale);
      let tx = anchorLeft ? xOf(idx) - tw - 7 : xOf(idx) - tw / 2;
      tx = Math.max(1, Math.min(width - tw - 1, tx));
      let y = ty;
      if (y < 1) y = 1;
      if (y + th > height - 1) y = height - 1 - th;
      rect(bmp, tx - 1, y - 1, tx + tw, y + th, bg);
      drawText(bmp, tx, y, text, color ?? lc, scale);
      placedRects.push({ x0: tx, y0: y, x1: tx + tw, y1: y + th });
    };
    if (labelMode === 'all') {
      for (let i = 0; i < n; i++) placeMixed(i, i % 2 === 0);
    } else {
      let iMax = 0;
      let iMin = 0;
      for (let i = 1; i < n; i++) {
        if (Number(points[i].value) > Number(points[iMax].value)) iMax = i;
        if (Number(points[i].value) < Number(points[iMin].value)) iMin = i;
      }
      const minBelow = yOf(Number(points[iMin].value)) + 6 + th <= height - 1;
      if (iMax !== n - 1) placeAt(iMax, yOf(Number(points[iMax].value)) - th - 6);
      if (iMin !== iMax && iMin !== n - 1)
        placeAt(iMin, minBelow ? yOf(Number(points[iMin].value)) + 6 : yOf(Number(points[iMin].value)) - th - 6);
      placeAt(n - 1, yOf(last) - th - 6, true, main);
    }
  }

  // 右下角：本图绘制时间（最近一次推进时间）
  const stamp = (opts.stamp ?? '').trim();
  if (stamp) {
    const sc = opts.stampColor ?? [0xa8, 0xab, 0xb3];
    const tw = textWidth(stamp, 1);
    const tx = Math.max(pad, width - tw - 7);
    const ty = height - 7 - 6;
    rect(bmp, tx - 2, ty - 2, tx + tw + 1, ty + 8, bg);
    drawText(bmp, tx, ty, stamp, sc, 1);
  }

  return encodePng(bmp);
}
