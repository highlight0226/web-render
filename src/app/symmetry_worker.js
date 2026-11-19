// symmetry_worker.js -- 在 Worker 里跑 moyo-wasm，避免判定大体系时卡住界面
// 只做一件事：收 {cell, symprec}，回空间群 + 晶系/格系/Bravais 等 JSON 数据。

import init, { analyze_cell, space_group_type, hall_symbol_entries_from_number } from '../../lib/moyo/moyo_wasm.js';

let ready = null;

self.onmessage = async (e) => {
  const { id, cell, symprec } = e.data || {};
  try {
    if (!ready) ready = init();
    await ready;
    const ds = analyze_cell(JSON.stringify(cell), Number(symprec) || 0.05, 'Standard');
    const sg = space_group_type(ds.number);
    // VESTA 的 “Setting number” = 该空间群所有 Hall 设置中的序号（1 起）
    let settingNumber = null;
    try {
      const entries = hall_symbol_entries_from_number(ds.number) || [];
      const k = entries.findIndex(e => e.hall_number === ds.hall_number);
      if (k >= 0) settingNumber = k + 1;
    } catch { /* 旧版 wasm 没有该查询时保持 null */ }
    self.postMessage({
      id,
      ok: true,
      result: {
        number: ds.number,
        hm: ds.hm_symbol,
        hallNumber: ds.hall_number,
        settingNumber,
        crystalSystem: String(sg.crystal_system || '').toLowerCase(),
        latticeSystem: String(sg.lattice_system || '').toLowerCase(),
        crystalFamily: String(sg.crystal_family || '').toLowerCase(),
        bravaisClass: sg.bravais_class,
        geometricCrystalClass: sg.geometric_crystal_class,
        arithmeticSymbol: sg.arithmetic_symbol,
        operations: (ds.operations || []).length,
        wyckoffs: [...new Set(ds.wyckoffs || [])],
        symprec: ds.symprec,
        stdBasis: ds.std_cell && ds.std_cell.lattice ? ds.std_cell.lattice.basis : null,
        primBasis: ds.prim_std_cell && ds.prim_std_cell.lattice ? ds.prim_std_cell.lattice.basis : null,
      },
    });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err && err.message ? err.message : err) });
  }
};
