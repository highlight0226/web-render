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

/** RGBA 帧 → 调色板索引（逐帧处理 + 限界缓存，避免同时驻留全部索引帧） */
function makeIndexer(palette) {
  const cache = new Map();
  return (rgba) => {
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
        if (cache.size > 65536) cache.clear();   // 限界：极多渐变色时不无限膨胀
        cache.set(key, best);
      }
      out[j] = best;
    }
    return out;
  };
}

/** 可增长字节缓冲：避免 number[] + Uint8Array.from 的数倍内存开销 */
function byteSink(cap = 1 << 16) {
  let buf = new Uint8Array(cap), n = 0;
  const need = (k) => {
    if (n + k <= buf.length) return;
    let c = buf.length;
    while (c < n + k) c *= 2;
    const nb = new Uint8Array(c); nb.set(buf.subarray(0, n)); buf = nb;
  };
  return {
    push(...vals) { need(vals.length); for (const v of vals) buf[n++] = v & 0xff; },
    pushBytes(arr) { need(arr.length); buf.set(arr, n); n += arr.length; },
    bytes() { return buf.slice(0, n); },
  };
}

/** GIF LZW：返回已分块的压缩字节（不含 min code size / 子块长度） */
function lzw(indices) {
  const bytes = byteSink();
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
  return bytes.bytes();
}

function u16(n, out) { out.push(n & 0xff, (n >>> 8) & 0xff); }

/**
 * @param {Uint8ClampedArray[]} frames RGBA 帧，尺寸一致
 * @param {{width:number,height:number,fps?:number}} opts
 * @returns {Uint8Array} GIF89a 文件字节
 */
function writeGifHeader(out, w, h, palette) {
  const ascii = (s) => { for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i)); };
  ascii('GIF89a');
  u16(w, out); u16(h, out);
  out.push(0xf7, 0, 0);                                   // GCT 256 色
  out.pushBytes(palette);
  // NETSCAPE2.0 无限循环扩展
  out.push(0x21, 0xff, 0x0b); ascii('NETSCAPE2.0');
  out.push(0x03, 0x01, 0x00, 0x00, 0x00);
}

function writeGifFrame(out, ind, w, h, delay) {
  out.push(0x21, 0xf9, 0x04, 0x08); u16(delay, out); out.push(0x00, 0x00);
  out.push(0x2c); u16(0, out); u16(0, out); u16(w, out); u16(h, out); out.push(0x00);
  out.push(0x08);                                         // LZW min code size
  const packed = lzw(ind);
  for (let i = 0; i < packed.length; i += 255) {
    out.push(Math.min(255, packed.length - i));
    out.pushBytes(packed.subarray(i, i + 255));
  }
  out.push(0x00);                                         // 数据块终止
}

export function encodeGIF(frames, opts) {
  const w = opts.width, h = opts.height;
  if (!frames.length || !w || !h) throw new Error('GIF 编码需要至少一帧和非零尺寸');
  const delay = Math.max(2, Math.round(100 / (opts.fps || 12)));
  const palette = buildPalette(frames, w, h);
  const indexOne = makeIndexer(palette);
  const out = byteSink();
  writeGifHeader(out, w, h, palette);
  for (const rgba of frames) writeGifFrame(out, indexOne(rgba), w, h, delay);
  out.push(0x3b);
  return out.bytes();
}

/** 异步版：每 yieldEvery 帧让出主线程，编码逻辑与 encodeGIF 完全一致 */
export async function encodeGIFAsync(frames, opts, yieldEvery = 8) {
  const w = opts.width, h = opts.height;
  if (!frames.length || !w || !h) throw new Error('GIF 编码需要至少一帧和非零尺寸');
  const delay = Math.max(2, Math.round(100 / (opts.fps || 12)));
  const palette = buildPalette(frames, w, h);
  const indexOne = makeIndexer(palette);
  const out = byteSink();
  writeGifHeader(out, w, h, palette);
  for (let i = 0; i < frames.length; i++) {
    writeGifFrame(out, indexOne(frames[i]), w, h, delay);
    if ((i + 1) % Math.max(1, yieldEvery) === 0) await new Promise(r => setTimeout(r, 0));
  }
  out.push(0x3b);
  return out.bytes();
}
