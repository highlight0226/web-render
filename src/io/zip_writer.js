// zip_writer.js -- 最小 ZIP store 打包（无压缩、无依赖）
//
// PNG 本身已压缩，store 模式的 ZIP 只做封装：实现短、确定性高、可直接被
// Windows / macOS / Linux / Python zipfile 读取。条目数/总大小按 ZIP32 处理。

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosStamp(d = new Date()) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (Math.floor(d.getSeconds() / 2));
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time: time & 0xffff, date: date & 0xffff };
}

/**
 * @param {{name:string, blob:Blob}[]} entries
 * @returns {Promise<Blob>} application/zip
 */
export async function createZip(entries) {
  if (!entries || !entries.length) throw new Error('ZIP 没有条目');
  const enc = new TextEncoder();
  const { time, date } = dosStamp();
  const local = [], central = [];
  let offset = 0;

  for (const e of entries) {
    const name = enc.encode(e.name);
    // ZIP APPNOTE bit 11：文件名是 UTF-8；中文名不设这个位会在解压端按 CP437 乱码
    const utf8Flag = [...e.name].some(ch => ch.charCodeAt(0) > 127) ? 0x0800 : 0;
    const data = new Uint8Array(await e.blob.arrayBuffer());
    const crc = crc32(data);
    const size = data.length;

    const lh = new Uint8Array(30 + name.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); lv.setUint16(6, utf8Flag, true); lv.setUint16(8, 0, true);   // 压缩方法固定 store
    lv.setUint16(10, time, true); lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true); lv.setUint32(18, size, true); lv.setUint32(22, size, true);
    lv.setUint16(26, name.length, true); lv.setUint16(28, 0, true);
    lh.set(name, 30);
    local.push(lh, data);

    const ch = new Uint8Array(46 + name.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
    cv.setUint16(8, utf8Flag, true); cv.setUint16(10, 0, true);
    cv.setUint16(12, time, true); cv.setUint16(14, date, true);
    cv.setUint32(16, crc, true); cv.setUint32(20, size, true); cv.setUint32(24, size, true);
    cv.setUint16(28, name.length, true);
    cv.setUint16(30, 0, true); cv.setUint16(32, 0, true); cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true); cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    ch.set(name, 46);
    central.push(ch);

    offset += lh.length + size;
  }

  const cdSize = central.reduce((s, c) => s + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true); ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true); ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true); ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...local, ...central, eocd], { type: 'application/zip' });
}

export const ZIP_CRC32_FOR_TEST = crc32;
