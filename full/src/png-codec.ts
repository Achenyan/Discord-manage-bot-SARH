/** 纯 TS PNG 编码工具：供折线图（RGB）与农场合成图（RGBA）共用。 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function u32(n: number): Uint8Array {
  return new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let len = 0;
  for (const part of parts) len += part.length;
  const out = new Uint8Array(len);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = new Uint8Array([type.charCodeAt(0), type.charCodeAt(1), type.charCodeAt(2), type.charCodeAt(3)]);
  const body = concatBytes([typeBytes, data]);
  return concatBytes([u32(data.length), body, u32(crc32(body))]);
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
  return concatBytes(chunks);
}

async function encodePng(width: number, height: number, data: Uint8Array, bytesPerPixel: number): Promise<Uint8Array> {
  const stride = width * bytesPerPixel;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type 0
    raw.set(data.subarray(y * stride, (y + 1) * stride), rowStart + 1);
  }
  const idat = await deflateZlib(raw);
  const colorType = bytesPerPixel === 4 ? 6 : 2;
  const ihdr = concatBytes([
    u32(width),
    u32(height),
    new Uint8Array([8, colorType, 0, 0, 0]),
  ]);
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return concatBytes([signature, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', new Uint8Array(0))]);
}

/** 编码 RGB 8bit PNG（每像素 3 字节，折线图用）。 */
export function encodePngRgb(width: number, height: number, data: Uint8Array): Promise<Uint8Array> {
  return encodePng(width, height, data, 3);
}

/** 编码 RGBA 8bit PNG（每像素 4 字节，农场合成图用）。 */
export function encodePngRgba(width: number, height: number, data: Uint8Array): Promise<Uint8Array> {
  return encodePng(width, height, data, 4);
}
