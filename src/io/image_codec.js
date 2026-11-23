// image_codec.js -- 把 WebGL 画布编码成多种图片格式（PNG / JPEG / BMP / TIFF）
//
// 为什么需要：浏览器原生 `canvas.toBlob` 只支持 png / jpeg / webp；
// BMP / TIFF 没有原生接口，这里手写编码器（零依赖，符合项目「lib/ 只放第三方」的约定）。
// 所有函数都从「已渲染好的画布」取像素，因此与渲染后端（three.js）完全解耦。

/**
 * 把画布按指定格式写成 Blob。
 * @param {HTMLCanvasElement} canvas 已渲染好的源画布（通常是 WebGLRenderer.domElement）
 * @param {'png'|'jpeg'|'bmp'|'tif'} fmt 目标格式
 * @param {number} [quality] jpeg 质量 0..1（其它格式忽略）
 * @returns {Promise<Blob>}
 */
export async function canvasToBlob(canvas, fmt, quality) {
  if (fmt === 'png') return await toBlob(canvas, 'image/png');
  if (fmt === 'jpeg') return await toBlob(canvas, 'image/jpeg', quality);
  if (fmt === 'webp') return await toBlob(canvas, 'image/webp', quality);
  // BMP / TIFF 需要逐像素数据：先画到 2D 画布再取 ImageData
  const c2 = document.createElement('canvas');
  c2.width = canvas.width; c2.height = canvas.height;
  const cx = c2.getContext('2d');
  cx.drawImage(canvas, 0, 0);
  const id = cx.getImageData(0, 0, canvas.width, canvas.height);
  if (fmt === 'bmp') return bmpBlob(id);
  if (fmt === 'tif') return tifBlob(id);
  throw new Error('不支持的图片格式：' + fmt);
}

/** 文件扩展名（含点） */
export function extOf(fmt) {
  return ({ png: '.png', jpeg: '.jpg', bmp: '.bmp', tif: '.tif' })[fmt] || '.png';
}

/** MIME 类型（用于「另存为」的 accept） */
export function mimeOf(fmt) {
  return ({ png: 'image/png', jpeg: 'image/jpeg', bmp: 'image/bmp', tif: 'image/tiff' })[fmt] || 'image/png';
}

/** 包一层 Promise 的 canvas.toBlob */
function toBlob(canvas, type, quality) {
  return new Promise(resolve => {
    canvas.toBlob(b => resolve(b), type, quality);
  });
}

/**
 * 纯函数：24-bit BMP 字节（BGR、底向上、未压缩）。与 DOM/Blob 解耦，便于单测。
 * @param {Uint8ClampedArray|Uint8Array} data RGBA，长度 = w*h*4
 * @returns {ArrayBuffer}
 */
export function encodeBMPBytes(data, w, h) {
  const stride = Math.ceil(w * 3 / 4) * 4;       // 每行 4 字节对齐
  const pxSize = stride * h;
  const buf = new ArrayBuffer(14 + 40 + pxSize);
  const dv = new DataView(buf);
  let o = 0;
  // ---- 文件头（BITMAPFILEHEADER）----
  dv.setUint8(o++, 0x42); dv.setUint8(o++, 0x4D); // 'BM'
  dv.setUint32(o, 14 + 40 + pxSize, true); o += 4; // 文件大小
  dv.setUint32(o, 0, true); o += 4;                // 保留
  dv.setUint32(o, 14 + 40, true); o += 4;          // 像素数据偏移
  // ---- 信息头（BITMAPINFOHEADER）----
  dv.setUint32(o, 40, true); o += 4;               // 头大小
  dv.setInt32(o, w, true); o += 4;                 // 宽
  dv.setInt32(o, h, true); o += 4;                 // 高（正数 = 底向上）
  dv.setUint16(o, 1, true); o += 2;                // 平面数
  dv.setUint16(o, 24, true); o += 2;               // 每像素位数
  dv.setUint32(o, 0, true); o += 4;                // BI_RGB，未压缩
  dv.setUint32(o, pxSize, true); o += 4;            // 像素数据大小
  dv.setInt32(o, 2835, true); o += 4;              // 水平分辨率 72 DPI
  dv.setInt32(o, 2835, true); o += 4;              // 垂直分辨率 72 DPI
  dv.setUint32(o, 0, true); o += 4;                // 调色板数
  dv.setUint32(o, 0, true); o += 4;                // 重要颜色数
  // ---- 像素（BGR，底向上）----
  for (let y = h - 1; y >= 0; y--) {
    let p = y * w * 4;
    for (let x = 0; x < w; x++) {
      const r = data[p], g = data[p + 1], b = data[p + 2];
      dv.setUint8(o++, b); dv.setUint8(o++, g); dv.setUint8(o++, r);
      p += 4;
    }
    // ⚠ 填充到 4 字节对齐：需要 (4 − w*3%4)%4 个 0，不是 w*3%4 个。
    // 原写法在 w*3%4 == 1 或 3 时填错字节数（w=1/2 会写越界抛 RangeError，w=3 每行少 2 字节导致图像斜切）。
    const pad = (4 - (w * 3) % 4) % 4;
    for (let k = 0; k < pad; k++) dv.setUint8(o++, 0);
  }
  return buf;
}

/** 24-bit BMP Blob（浏览器导出用） */
function bmpBlob(id) {
  return new Blob([encodeBMPBytes(id.data, id.width, id.height)], { type: 'image/bmp' });
}

/**
 * 纯函数：把 RGBA 像素（ImageData.data 那种 Uint8ClampedArray）编码成未压缩小端 RGB TIFF 字节。
 * baseline TIFF，仅用必要的 IFD 标签，主流看图/制图软件都能读（ImageJ / GIMP / 系统预览 / PPT / PIL）。
 * 与 DOM 解耦，便于在 Node 里单测（见 tools/tif_test.mjs）。
 * @param {Uint8ClampedArray|Uint8Array} data RGBA，长度 = w*h*4
 * @param {number} w
 * @param {number} h
 * @returns {ArrayBuffer}
 */
export function encodeTIFF(data, w, h) {
  const rowBytes = w * 3;
  const pxSize = rowBytes * h;
  const numEntries = 9;                              // ImageWidth/ImageLength/BitsPerSample/Compression/
                                                     // Photometric/StripOffsets/SamplesPerPixel/RowsPerStrip/StripByteCounts
  const ifdOffset = 8;
  const ifdSize = 2 + numEntries * 12 + 4;
  const bpsOffset = ifdOffset + ifdSize;            // BitsPerSample 的 3 个 SHORT 放在 IFD 之后
  const pxOffset = bpsOffset + 6;                    // 像素数据紧随其后（6 = 3×2 字节，已偶对齐）
  const buf = new ArrayBuffer(pxOffset + pxSize);
  const dv = new DataView(buf);
  let o = 0;
  // ---- 文件头 ----
  dv.setUint8(o++, 0x49); dv.setUint8(o++, 0x49);       // 'II' 小端
  dv.setUint16(o, 42, true); o += 2;
  dv.setUint32(o, ifdOffset, true); o += 4;
  // ---- IFD ----
  const ifd = ifdOffset;
  function entry(tag, type, count, value) {
    dv.setUint16(ifd + o, tag, true); o += 2;
    dv.setUint16(ifd + o, type, true); o += 2;
    dv.setUint32(ifd + o, count, true); o += 4;
    // SHORT 且 1~2 个 → 直接内联（占 4 字节：值 + 2 字节补零）；
    // 否则（含 BitsPerSample 的 3 个 SHORT）按「4 字节偏移」指向外部存储。
    if (type === 3 && count <= 2) { dv.setUint16(ifd + o, value, true); o += 2; dv.setUint16(ifd + o, 0, true); o += 2; }
    else { dv.setUint32(ifd + o, value, true); o += 4; }
  }
  dv.setUint16(ifd, numEntries, true); o = 2;
  entry(0x0100, 4, 1, w);                 // ImageWidth
  entry(0x0101, 4, 1, h);                 // ImageLength
  entry(0x0102, 3, 3, bpsOffset);         // BitsPerSample → 指向 bpsOffset 处的 3 个 SHORT（8/8/8）
  entry(0x0103, 3, 1, 1);                 // Compression = 1（未压缩）
  entry(0x0106, 3, 1, 2);                 // PhotometricInterpretation = 2（RGB）
  entry(0x0111, 4, 1, pxOffset);          // StripOffsets
  entry(0x0115, 3, 1, 3);                 // SamplesPerPixel = 3
  entry(0x0116, 4, 1, h);                 // RowsPerStrip
  entry(0x0117, 4, 1, pxSize);            // StripByteCounts
  dv.setUint32(ifd + o, 0, true); o += 4;  // 下一个 IFD 偏移 = 0
  // ---- BitsPerSample：3 个 SHORT = 8/8/8 ----
  dv.setUint16(bpsOffset, 8, true);
  dv.setUint16(bpsOffset + 2, 8, true);
  dv.setUint16(bpsOffset + 4, 8, true);
  // ---- 像素（RGB，从上到下）----
  o = pxOffset;
  for (let y = 0; y < h; y++) {
    let p = y * w * 4;
    for (let x = 0; x < w; x++) {
      dv.setUint8(o++, data[p]); dv.setUint8(o++, data[p + 1]); dv.setUint8(o++, data[p + 2]);
      p += 4;
    }
  }
  return buf;
}

function tifBlob(id) {
  const { width: w, height: h, data } = id;
  const buf = encodeTIFF(data, w, h);
  return new Blob([buf], { type: 'image/tiff' });
}
