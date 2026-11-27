// tif_test.mjs -- 用真实 encodeTIFF 生成 .tif，再用 libtiff(tiffinfo) 校验能否被正确解析。
import { encodeTIFF } from '../src/io/image_codec.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// 造一张 64×48 的渐变 RGBA（带一些边界值，确保不是纯色）
const w = 64, h = 48;
const data = new Uint8ClampedArray(w * h * 4);
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  const i = (y * w + x) * 4;
  data[i] = Math.round(255 * x / (w - 1));
  data[i + 1] = Math.round(255 * y / (h - 1));
  data[i + 2] = 128;
  data[i + 3] = 255;
}

const buf = encodeTIFF(data, w, h);
const out = path.join(os.tmpdir(), 'test_enc.tif');
let ok = true;
try {
  fs.writeFileSync(out, Buffer.from(buf));
  const info = execFileSync('tiffinfo', [out], { encoding: 'utf8' });
  console.log('---- tiffinfo ----');
  console.log(info);
  // 基本断言：能解析且报出正确的宽高与位深（libtiff 把 RGB 的 8/8/8 显示成单个 8；压缩显示成 None）
  if (!/Image Width:\s*64/.test(info)) { ok = false; console.log('FAIL: width'); }
  if (!/Image Length:\s*48/.test(info)) { ok = false; console.log('FAIL: length'); }
  if (!/Bits\/Sample:\s*8/.test(info)) { ok = false; console.log('FAIL: bits/sample'); }
  if (!/Samples\/Pixel:\s*3/.test(info)) { ok = false; console.log('FAIL: samples/pixel'); }
  if (!/Photometric Interpretation:\s*RGB/.test(info)) { ok = false; console.log('FAIL: photometric'); }
  if (!/Compression Scheme:\s*None/.test(info)) { ok = false; console.log('FAIL: compression'); }
} catch (e) {
  console.log('tiffinfo 不可用（可选外部工具，跳过该校验）：', e.message.split('\n')[0]);
}

// ---- 像素回读校验（纯 Node，始终执行；不依赖 tiffinfo）----
{
  const ab = fs.readFileSync(out);
  const dv = new DataView(ab.buffer, ab.byteOffset, ab.byteLength);
  // 解析 IFD 找到 StripOffsets / StripByteCounts / ImageWidth / ImageLength
  const le = true;
  const numEnt = dv.getUint16(8, le);
  let pxOff = -1, sw = w, sh = h;
  for (let i = 0; i < numEnt; i++) {
    const e = 10 + i * 12;
    const tag = dv.getUint16(e, le), type = dv.getUint16(e + 2, le), val = dv.getUint32(e + 8, le);
    if (tag === 0x0111) pxOff = val;
    if (tag === 0x0100) sw = val;
    if (tag === 0x0101) sh = val;
  }
  let pxMismatch = 0;
  for (let p = 0; p < sw * sh; p++) {
    const o = pxOff + p * 3;
    const r = dv.getUint8(o), g = dv.getUint8(o + 1), b = dv.getUint8(o + 2);
    if (r !== data[p * 4] || g !== data[p * 4 + 1] || b !== data[p * 4 + 2]) pxMismatch++;
  }
  if (pxMismatch) { ok = false; console.log('FAIL: 像素回读不一致，错', pxMismatch, '个'); }
  else console.log('像素回读一致：', sw * sh, '像素全部匹配');
}

console.log(ok ? '\nTIFF OK' : '\nTIFF FAIL');
process.exit(ok ? 0 : 1);
