// gif_encoder.js -- 极简 GIF89a 编码器（无依赖、离线可用）
//
// 只用于动画导出：输入若干 RGBA 帧，输出可循环播放的 GIF Blob/Uint8Array。
// 调色板用中位切分从采样像素生成 256 色；像素到调色板用缓存的最近色搜索。
// LZW 按 GIF 规范实现（MSB-first 码流按 LSB 位序写入，子块 ≤255 字节）。

const CLEAR = 256;
const END = 257;

/** 从 RGBA 帧里采样颜色，中位切分成最多 256 色 */
function buildPalette(frames, w, h) {
  const pixels = w * h;
  const total = Math.max(1, pixels * frames.length);
  const step = Math.max(1, Math.floor(total / 60000));
  const samples = [];
  let idx = 0;
  for (const rgba of frames) {
    for (let p = 0; p < pixels; p += step) {
      const i = p * 4;
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2], a = rgba[i + 3];
      if (a < 8) continue;
      samples.push([r, g, b]);
      idx++;
    }
  }
  if (!samples.length) return new Uint8Array(768);

  let boxes = [samples];
  const score = (box) => {
    let rmin = 255, rmax = 0, gmin = 255, gmax = 0, bmin = 255, bmax = 0;
    for (const c of box) {
      if (c[0] < rmin) rmin = c[0]; if (c[0] > rmax) rmax = c[0];
      if (c[1] < gmin) gmin = c[1]; if (c[1] > gmax) gmax = c[1];
      if (c[2] < bmin) bmin = c[2]; if (c[2] > bmax) bmax = c[2];
    }
    return Math.max(rmax - rmin, gmax - gmin, bmax - bmin) * Math.sqrt(box.length);
  };
  while (boxes.length < 256) {
    // 选分数最高的盒子切分
    let bi = -1, bs = -1;
    for (let i = 0; i < boxes.length; i++) {
      if (boxes[i].length < 2) continue;
      const s = score(boxes[i]);
      if (s > bs) { bs = s; bi = i; }
    }
    if (bi < 0 || bs <= 0) break;
    const box = boxes[bi];
    let rmin = 255, rmax = 0, gmin = 255, gmax = 0, bmin = 255, bmax = 0;
    for (const c of box) {
      if (c[0] < rmin) rmin = c[0]; if (c[0] > rmax) rmax = c[0];
      if (c[1] < gmin) gmin = c[1]; if (c[1] > gmax) gmax = c[1];
      if (c[2] < bmin) bmin = c[2]; if (c[2] > bmax) bmax = c[2];
    }
    const ranges = [rmax - rmin, gmax - gmin, bmax - bmin];
    const ch = ranges[0] >= ranges[1] && ranges[0] >= ranges[2] ? 0 : (ranges[1] >= ranges[2] ? 1 : 2);
    box.sort((a, b) => a[ch] - b[ch]);
    const cut = box.length >> 1;
    boxes.splice(bi, 1, box.slice(0, cut), box.slice(cut));
  }

  const table = new Uint8Array(768);
  for (let i = 0; i < boxes.length; i++) {
    const box = boxes[i];
    let r = 0, g = 0, b = 0;
    for (const c of box) { r += c[0]; g += c[1]; b += c[2]; }
    const n = box.length || 1;
    table[i * 3] = Math.round(r / n);
    table[i * 3 + 1] = Math.round(g / n);
    table[i * 3 + 2] = Math.round(b / n);
  }
  return table;
}

/** RGBA 帧 → 全局调色板索引帧 */
function indexFrames(frames, palette) {
  const cache = new Map();
  return frames.map((rgba) => {
    const out = new Uint8Array(rgba.length / 4);
    for (let i = 0, j = 0; i < rgba.length; i += 4, j++) {
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      const key = (r << 16) | (g << 8) | b;
      let best = cache.get(key);
      if (best === undefined) {
        let bd = Infinity;
        for (let k = 0; k < 256; k++) {
          const dr = r - palette[k * 3], dg = g - palette[k * 3 + 1], db = b - palette[k * 3 + 2];
          const d = dr * dr + dg * dg + db * db;
          if (d < bd) { bd = d; best = k; }
        }
        cache.set(key, best);
      }
      out[j] = best;
    }
    return out;
  });
}

/** GIF LZW：返回已分块的压缩字节（不含 min code size / 子块长度） */
function lzw(indices) {
  const bytes = [];
  let cur = 0, bits = 0;
  let codeSize = 9, maxCode = 511, next = 258;
  let reset = false;
  // GIF 的码宽要在「输出一个 code 之后」按字典大小调整；提前一位会让解码器失步。
  const emit = (code) => {
    cur |= code << bits;
    bits += codeSize;
    while (bits >= 8) { bytes.push(cur & 0xff); cur >>>= 8; bits -= 8; }
    if (reset) { codeSize = 9; maxCode = 511; reset = false; }
    else if (next > maxCode && codeSize < 12) { codeSize++; maxCode = (1 << codeSize) - 1; }
  };
  let dict = new Map();
  emit(CLEAR);
  if (!indices.length) { emit(END); }
  else {
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const key = prefix * 256 + k;
      const found = dict.get(key);
      if (found !== undefined) { prefix = found; continue; }
      emit(prefix);
      if (next < 4096) dict.set(key, next++);
      else { reset = true; emit(CLEAR); dict = new Map(); next = 258; }
      prefix = k;
    }
    emit(prefix);
    emit(END);
  }
  if (bits > 0) bytes.push(cur & 0xff);
  return bytes;
}

function u16(n, out) { out.push(n & 0xff, (n >>> 8) & 0xff); }

/**
 * @param {Uint8ClampedArray[]} frames RGBA 帧，尺寸一致
 * @param {{width:number,height:number,fps?:number}} opts
 * @returns {Uint8Array} GIF89a 文件字节
 */
export function encodeGIF(frames, opts) {
  const w = opts.width, h = opts.height;
  if (!frames.length || !w || !h) throw new Error('GIF 编码需要至少一帧和非零尺寸');
  const delay = Math.max(2, Math.round(100 / (opts.fps || 12)));
  const palette = buildPalette(frames, w, h);
  const indexed = indexFrames(frames, palette);

  const out = [];
  const ascii = (s) => { for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i)); };
  ascii('GIF89a');
  u16(w, out); u16(h, out);
  out.push(0xf7, 0, 0);                                   // GCT 256 色
  for (let i = 0; i < 768; i++) out.push(palette[i]);
  // NETSCAPE2.0 无限循环扩展
  out.push(0x21, 0xff, 0x0b); ascii('NETSCAPE2.0');
  out.push(0x03, 0x01, 0x00, 0x00, 0x00);

  for (const ind of indexed) {
    out.push(0x21, 0xf9, 0x04, 0x08); u16(delay, out); out.push(0x00, 0x00);
    out.push(0x2c); u16(0, out); u16(0, out); u16(w, out); u16(h, out); out.push(0x00);
    out.push(0x08);                                       // LZW min code size
    const packed = lzw(ind);
    for (let i = 0; i < packed.length; i += 255) {
      const part = packed.slice(i, i + 255);
      out.push(part.length); for (const b of part) out.push(b);
    }
    out.push(0x00);                                       // 数据块终止
  }
  out.push(0x3b);
  return Uint8Array.from(out);
}
