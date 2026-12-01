"""make_layer_fixtures.py -- 重新生成 atest/layer_cif/（每个 layer group 一个真实二维材料 CIF）

数据源：2DMatPedia（Zhou et al., Sci Data 6, 86 (2019)）的整库 JSON
        http://www.2dmatpedia.org/static/db.json.gz   （约 5.7 MB，逐行 JSON）
层群：  spglib >= 2.5 的 `get_layergroup(cell, aperiodic_dir=2)`（本项目用的是 2.8.0）

用法：
    python tools/make_layer_fixtures.py                # 缺 db.json.gz 时自动下载
    python tools/make_layer_fixtures.py --db D:/tmp/db.json.gz --symprec 1e-3

产物：
    atest/layer_cif/LG###_<formula>_<2dm id>.cif   73 个（80 个层群里真实材料能覆盖的）
    atest/layer_cif/index.json                     逐文件元数据（README 的表格由它生成）

注意：写盘统一成 P1 + 全部原子。层群不是 3D 空间群，CIF 里无法声明，
      层群信息放在文件头注释与 index.json 里。
"""

import argparse
import collections
import gzip
import json
import math
import os
import glob
import re
import sys
import urllib.request

import numpy as np
import spglib

DB_URL = 'http://www.2dmatpedia.org/static/db.json.gz'
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(HERE, '..', 'atest', 'layer_cif'))

ELEMENTS = ('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr '
            'Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu '
            'Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr').split()
Z = {s: i + 1 for i, s in enumerate(ELEMENTS)}
EL = {v: k for k, v in Z.items()}


def score(e, nat):
    """越小越优先：优先 2–8 原子的“正经”单胞、非磁性、有带隙、公式短。"""
    gap = e.get('bandgap') or 0
    tidy = 0 if 2 <= nat <= 8 else (1 if nat == 1 else 2)
    return (tidy, 0 if not e.get('total_magnetization') else 1,
            0 if gap > 0.1 else 1, nat, len(e['formula_pretty']))


def cellparams(lat):
    a, b, c = (float(np.linalg.norm(v)) for v in lat)
    al = math.degrees(math.acos(np.dot(lat[1], lat[2]) / (b * c)))
    be = math.degrees(math.acos(np.dot(lat[0], lat[2]) / (a * c)))
    ga = math.degrees(math.acos(np.dot(lat[0], lat[1]) / (a * b)))
    return a, b, c, al, be, ga


def clean(s):
    return re.sub(r'[^A-Za-z0-9]+', '', str(s))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--db', default=os.path.join(HERE, '..', 'atest', '_tmp', 'db.json.gz'))
    ap.add_argument('--symprec', type=float, default=1e-3)
    args = ap.parse_args()

    db = os.path.abspath(args.db)
    if not os.path.exists(db):
        os.makedirs(os.path.dirname(db), exist_ok=True)
        print(f'下载 {DB_URL} → {db}')
        urllib.request.urlretrieve(DB_URL, db)

    best = {}
    total = 0
    with gzip.open(db, 'rt', encoding='utf-8') as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            e = json.loads(line)
            total += 1
            st = e['structure']
            lat = np.array(st['lattice']['matrix'], float)
            pos = np.array([s['abc'] for s in st['sites']], float)
            nums = np.array([Z[s['species'][0]['element']] for s in st['sites']], int)
            d = spglib.get_layergroup((lat, pos, nums), aperiodic_dir=2, symprec=args.symprec)
            if d is None:
                continue
            # 2DMatPedia 的 sg_number 对 top-down 条目记的是母体块体空间群，与单层自身不一定相同；
            # 这里再算一次单层自身的 3D 空间群，两个都存下来（README 分两列写，并注明）。
            d3 = spglib.get_symmetry_dataset((lat, pos, nums), symprec=args.symprec)
            lg = int(d.number)
            sc = score(e, len(pos))
            cur = best.get(lg)
            if cur is None or sc < cur['score']:
                best[lg] = {'score': sc, 'lg': lg, 'sym': d.international, 'id': e['material_id'],
                            'formula': e['formula_pretty'], 'nat': len(pos), 'sg': e.get('sg_number'),
                            'sg_sym': e.get('sg_symbol'), 'gap': e.get('bandgap'),
                            'process': e.get('discovery_process'), 'lat': lat, 'pos': pos, 'nums': nums,
                            'sg_self': int(d3.number) if d3 is not None else None,
                            'sg_self_sym': d3.international if d3 is not None else None}

    os.makedirs(OUT, exist_ok=True)
# 清理上一次生成的旧夹具：残留 CIF 会污染下游按目录扫描的计数与覆盖表
for _old in glob.glob(os.path.join(OUT, 'LG*.cif')):
    os.remove(_old)
    index = []
    for lg in sorted(best):
        r = best[lg]
        a, b, c, al, be, ga = cellparams(r['lat'])
        labels, cnt = [], collections.Counter()
        for z in r['nums']:
            el = EL[z]
            cnt[el] += 1
            labels.append(f'{el}{cnt[el]}')
        fname = f'LG{lg:03d}_{clean(r["formula"])}_{clean(r["id"])}.cif'
        lines = [
            f'# 2DMatPedia {r["id"]} · {r["formula"]} · layer group {lg} ({r["sym"]})',
            f'# 3D space group {r["sg"]} ({r["sg_sym"]}) · source: {r["process"]} · bandgap {r["gap"]} eV',
            '# 单层结构（真空沿 c）；按 P1 写入全部原子，层群由 spglib get_layergroup 判定。',
            f'data_{clean(r["id"])}',
            f"_chemical_formula_sum '{r['formula']}'",
            f'_cell_length_a {a:.6f}',
            f'_cell_length_b {b:.6f}',
            f'_cell_length_c {c:.6f}',
            f'_cell_angle_alpha {al:.6f}',
            f'_cell_angle_beta {be:.6f}',
            f'_cell_angle_gamma {ga:.6f}',
            '_cell_volume %.4f' % abs(float(np.linalg.det(r['lat']))),
            "_symmetry_space_group_name_H-M 'P 1'",
            '_symmetry_Int_Tables_number 1',
            'loop_', '_atom_site_label', '_atom_site_type_symbol',
            '_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z', '_atom_site_occupancy',
        ]
        for lab, z, p in zip(labels, r['nums'], r['pos']):
            lines.append(f'{lab} {EL[z]} {p[0]:.8f} {p[1]:.8f} {p[2]:.8f} 1.0')
        with open(os.path.join(OUT, fname), 'w', encoding='utf-8', newline='\n') as fh:
            fh.write('\n'.join(lines) + '\n')
        index.append({'file': fname, 'lg': lg, 'sym': r['sym'], 'id': r['id'], 'formula': r['formula'],
                      'nat': r['nat'], 'sg': r['sg'], 'sg_sym': r['sg_sym'],
                      'sg_self': r.get('sg_self'), 'sg_self_sym': r.get('sg_self_sym'), 'gap': r['gap'],
                      'a': round(a, 4), 'b': round(b, 4), 'c': round(c, 4),
                      'gamma': round(ga, 3), 'alpha': round(al, 3), 'beta': round(be, 3)})

    with open(os.path.join(OUT, 'index.json'), 'w', encoding='utf-8') as fh:
        json.dump(index, fh, ensure_ascii=False, indent=1)

    missing = [n for n in range(1, 81) if n not in best]
    print(f'{total} 条结构 → {len(index)} 个层群 CIF → {OUT}')
    print('未覆盖层群：', missing)


if __name__ == '__main__':
    sys.exit(main())
