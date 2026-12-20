// server/engine2/palette.mjs：从参考资产（PNG）提取主色板，生成 design tokens。
//
// 目的（S91 边界）：资产管线不只「存得住」，还能自动提取主色/辅色，
// 让 agent 在原型里使用 --brand-* 变量，而不是完全靠肉眼猜。
// 支持 8-bit PNG（RGB/RGBA/灰度/调色板，非 Adam7 隔行）；JPEG/WebP 暂不支持。
import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readUInt32(buffer, offset) {
  return buffer.readUInt32BE(offset);
}

function parsePng(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 33 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('不是合法 PNG（签名不匹配）');
  }
  let offset = 8;
  let ihdr = null;
  let palette = null;
  let transparency = null;
  const idat = [];
  while (offset + 8 <= buffer.length) {
    const length = readUInt32(buffer, offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.length) throw new Error('PNG chunk 越界');
    const data = buffer.subarray(dataStart, dataEnd);
    if (type === 'IHDR') {
      ihdr = {
        width: readUInt32(data, 0),
        height: readUInt32(data, 4),
        bitDepth: data[8],
        colorType: data[9],
        compression: data[10],
        filter: data[11],
        interlace: data[12],
      };
    } else if (type === 'PLTE') palette = Buffer.from(data);
    else if (type === 'tRNS') transparency = Buffer.from(data);
    else if (type === 'IDAT') idat.push(Buffer.from(data));
    else if (type === 'IEND') break;
    offset = dataEnd + 4;
  }
  if (!ihdr) throw new Error('PNG 缺少 IHDR');
  if (ihdr.bitDepth !== 8) throw new Error(`暂不支持 bitDepth=${ihdr.bitDepth}（仅 8-bit PNG）`);
  if (ihdr.interlace !== 0) throw new Error('暂不支持 Adam7 隔行 PNG');
  if (![0, 2, 3, 6].includes(ihdr.colorType)) throw new Error(`不支持的 PNG colorType=${ihdr.colorType}`);
  if (!idat.length) throw new Error('PNG 缺少 IDAT');
  const inflated = zlib.inflateSync(Buffer.concat(idat));
  return { ihdr, palette, transparency, inflated };
}

const CHANNELS = { 0: 1, 2: 3, 3: 1, 6: 4 };

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/** 解码 PNG 为像素数组（RGBA）。 */
export function decodePng(buffer) {
  const { ihdr, palette, transparency, inflated } = parsePng(buffer);
  const width = ihdr.width;
  const height = ihdr.height;
  const channels = CHANNELS[ihdr.colorType];
  const stride = width * channels;
  const expected = height * (stride + 1);
  if (inflated.length < expected) throw new Error('PNG 像素数据不完整');
  const pixels = Buffer.alloc(width * height * 4);
  let previous = Buffer.alloc(stride);
  let cursor = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = inflated[cursor];
    cursor += 1;
    const row = Buffer.from(inflated.subarray(cursor, cursor + stride));
    cursor += stride;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? row[x - channels] : 0;
      const up = previous[x] || 0;
      const upLeft = x >= channels ? previous[x - channels] || 0 : 0;
      let value = row[x];
      if (filter === 1) value = (value + left) & 0xff;
      else if (filter === 2) value = (value + up) & 0xff;
      else if (filter === 3) value = (value + Math.floor((left + up) / 2)) & 0xff;
      else if (filter === 4) value = (value + paeth(left, up, upLeft)) & 0xff;
      else if (filter !== 0) throw new Error(`未知 PNG filter=${filter}`);
      row[x] = value;
    }
    previous = row;
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      let r; let g; let b; let a = 255;
      if (ihdr.colorType === 0) {
        r = g = b = row[x];
      } else if (ihdr.colorType === 2) {
        r = row[x * 3]; g = row[x * 3 + 1]; b = row[x * 3 + 2];
      } else if (ihdr.colorType === 3) {
        const paletteIndex = row[x];
        if (!palette || paletteIndex * 3 + 2 >= palette.length) throw new Error('PNG 调色板索引越界');
        r = palette[paletteIndex * 3]; g = palette[paletteIndex * 3 + 1]; b = palette[paletteIndex * 3 + 2];
        if (transparency && paletteIndex < transparency.length) a = transparency[paletteIndex];
      } else {
        r = row[x * 4]; g = row[x * 4 + 1]; b = row[x * 4 + 2]; a = row[x * 4 + 3];
      }
      pixels[index * 4] = r;
      pixels[index * 4 + 1] = g;
      pixels[index * 4 + 2] = b;
      pixels[index * 4 + 3] = a;
    }
  }
  return { width, height, pixels };
}

function toHex(r, g, b) {
  return `#${[r, g, b].map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}

function rgbToHsl(r, g, b) {
  const rn = r / 255; const gn = g / 255; const bn = b / 255;
  const max = Math.max(rn, gn, bn); const min = Math.min(rn, gn, bn);
  const lightness = (max + min) / 2;
  let h = 0; let s = 0;
  if (max !== min) {
    const d = max - min;
    s = lightness > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
    else if (max === gn) h = ((bn - rn) / d + 2) / 6;
    else h = ((rn - gn) / d + 4) / 6;
  }
  return { h: Math.round(h * 360), s: Math.round(s * 100), l: Math.round(lightness * 100) };
}

/** 从像素中提取主色板。 */
export function extractPalette({ width, height, pixels }, { maxColors = 6 } = {}) {
  const step = Math.max(1, Math.floor(Math.max(width, height) / 240));
  const buckets = new Map();
  let sampled = 0;
  let alphaSum = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const offset = (y * width + x) * 4;
      const a = pixels[offset + 3];
      if (a < 16) continue;
      sampled += 1;
      alphaSum += a;
      const r = pixels[offset]; const g = pixels[offset + 1]; const b = pixels[offset + 2];
      const key = `${r >> 4}:${g >> 4}:${b >> 4}`;
      const bucket = buckets.get(key) || { count: 0, r: 0, g: 0, b: 0 };
      bucket.count += 1;
      bucket.r += r; bucket.g += g; bucket.b += b;
      buckets.set(key, bucket);
    }
  }
  const minCount = Math.max(2, Math.floor(sampled * 0.003));
  const colors = [...buckets.values()]
    .filter((bucket) => bucket.count >= minCount)
    .map((bucket) => {
      const r = Math.round(bucket.r / bucket.count);
      const g = Math.round(bucket.g / bucket.count);
      const b = Math.round(bucket.b / bucket.count);
      return { hex: toHex(r, g, b), r, g, b, count: bucket.count, ratio: bucket.count / Math.max(1, sampled), ...rgbToHsl(r, g, b) };
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, maxColors);
  const dominant = colors[0] || { hex: '#ffffff', r: 255, g: 255, b: 255, ratio: 1, h: 0, s: 0, l: 100 };
  const accentCandidates = colors.filter((item) => item.s > 25 && Math.abs(item.l - dominant.l) > 12);
  const accent = (accentCandidates.sort((a, b) => b.s * b.count - a.s * a.count)[0] || colors[1] || dominant);
  const brightness = colors.reduce((sum, item) => sum + item.l * item.ratio, 0) / Math.max(0.0001, colors.reduce((sum, item) => sum + item.ratio, 0));
  return {
    colors: colors.map(({ count, ...item }) => item),
    dominant,
    accent,
    brightness: Math.round(brightness),
    opaqueRatio: Number((alphaSum / Math.max(1, sampled) / 255).toFixed(3)),
    sampled,
  };
}

export function paletteFromPngBuffer(buffer) {
  const decoded = decodePng(buffer);
  return { image: { width: decoded.width, height: decoded.height }, ...extractPalette(decoded) };
}

export function paletteToTokens(sourcePath, buffer) {
  const palette = paletteFromPngBuffer(buffer);
  return {
    schema: 'aisep-design-tokens/1',
    source: sourcePath,
    sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
    generatedAt: new Date().toISOString(),
    image: palette.image,
    brightness: palette.brightness,
    palette: palette.colors,
    dominant: palette.dominant.hex,
    accent: palette.accent.hex,
  };
}

export function readTokensFile(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
