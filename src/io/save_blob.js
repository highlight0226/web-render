// save_blob.js -- 把 Blob 存到磁盘（PNG / 文本 / 任意二进制共用）
//
// 两级策略：
//   1) File System Access API 的 showSaveFilePicker —— 让用户选路径（体验最好）
//   2) `<a download href=createObjectURL(blob)>` —— 兼容不支持 picker 的浏览器/上下文
//
// ⚠ 坑（踩过）：showSaveFilePicker **必须在用户手势的同一个 task 里调用**。
//   一旦先 await 了耗时操作（比如高分辨率渲染），transient activation 可能已失效 → SecurityError。
//   所以调用方要先把文件名算好、先拿句柄，再去干重活。
// ⚠ AbortError = 用户主动取消（不是错误）。

/**
 * 弹出「另存为」对话框。
 * @param {string} suggestedName 建议文件名（含扩展名）
 * @param {Record<string,string[]>} [accept] 例如 { 'image/png': ['.png'] }
 * @returns {Promise<{kind:'handle',handle:any}|{kind:'cancel'}|{kind:'none'}>}
 */
export async function pickSaveHandle(suggestedName, accept) {
  if (!window.showSaveFilePicker) return { kind: 'none' };
  const opts = { suggestedName };
  if (accept) {
    const desc = Object.values(accept).flat().join('/');
    opts.types = [{ description: desc || '文件', accept }];
  }
  try {
    const handle = await window.showSaveFilePicker(opts);
    return { kind: 'handle', handle };
  } catch (e) {
    if (e && e.name === 'AbortError') return { kind: 'cancel' };
    // iframe / 非安全上下文 / 策略禁止 → 回退到 a[download]
    console.warn('[save] showSaveFilePicker 不可用，回退到下载：', e);
    return { kind: 'none' };
  }
}

/**
 * 写入磁盘（句柄失败自动回退下载）。
 * @returns {Promise<'saved'|'downloaded'|'cancel'|'fail'>}
 */
export async function writeBlobToDisk(pick, blob, name) {
  if (pick.kind === 'cancel') return 'cancel';
  if (pick.kind === 'handle') {
    try {
      const w = await pick.handle.createWritable();
      await w.write(blob); await w.close();
      return 'saved';
    } catch (e) {
      console.error('[save] 写入失败，回退到下载：', e);
    }
  }
  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.style.display = 'none';
    document.body.appendChild(a); a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 4000);
    return 'downloaded';
  } catch (e) {
    console.error('[save] 下载也失败：', e);
    return 'fail';
  }
}

/**
 * 直接触发浏览器下载（不弹「另存为」对话框）。
 * 用于一次要导多个文件（逐个渲染各子窗口）的情形 —— 那种情况下无法反复弹 save picker
 * （transient activation 在一次 await 后就失效），下载不受此限制。
 * @returns {boolean} 是否成功触发
 */
export function downloadBlob(blob, name) {
  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.style.display = 'none';
    document.body.appendChild(a); a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 4000);
    return true;
  } catch (e) {
    console.error('[save] 下载失败：', e);
    return false;
  }
}

/**
 * 一步保存（内部先取句柄再写）。**必须在用户手势回调里直接调用**（见文件头的坑）。
 * @returns {Promise<'saved'|'downloaded'|'cancel'|'fail'>}
 */
export async function saveBlob(blob, name, accept) {
  const pick = await pickSaveHandle(name, accept);
  return writeBlobToDisk(pick, blob, name);
}

/** 保存纯文本（导出结构/输入文件用） */
export function saveText(text, name, mime = 'text/plain;charset=utf-8') {
  return saveBlob(new Blob([text], { type: mime }), name);
}
