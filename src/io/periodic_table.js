// periodic_table.js -- 元素周期表数据（全项目**唯一**的元素信息来源）
//
// 其他模块一律通过本文件的函数/查表取值，**不要在别处再建一份元素表**。
// 这样加一种元素只需改一处，颜色、半径、成键判据、分子量会一起生效。
//
// ---------------------------------------------------------------------------
// 字段说明（每行一条，见下方 RAW 的列序）
// ---------------------------------------------------------------------------
//   Z     原子序数
//   sym   元素符号（标准大小写：首字母大写、次字母小写）
//   name  英文名
//   zh    中文名（Z ≥ 104 的超重元素尚无统一中文名，留空）
//   mass  相对原子质量 —— IUPAC 2021 标准原子量（区间值取常用值）；
//         无稳定同位素的元素取最长寿命同位素的质量数
//   vdw   范德华半径 (Å) —— Bondi 1964（主族）+ Alvarez 2013（金属/镧系）扩展；用于 CPK 球、接触判定
//   rcov  共价半径 (Å)   —— Cordero et al. 2008（低自旋值）；用于成键判据
//   val   价电子数       —— 主族 = 最外层 ns+np；d 区 = ns+(n−1)d（即族序数）；f 区 = 4f+5d+6s
//   conf  价电子构型（纯 ASCII，如 '2s2 2p4'；上标由 fmtConf() 渲染）
//   en    Pauling 电负性 —— 无可信值者（He/Ne/Ar、超重元素）记 0
//   cat   分类 —— alkali 碱金属 / alkaline 碱土金属 / transition 过渡金属 / post 主族金属(贫金属)
//                 metalloid 类金属 / nonmetal 非金属 / halogen 卤素 / noble 稀有气体
//                 lanthanide 镧系 / actinide 锕系
//   color CPK/Jmol 颜色（sRGB 十六进制）
//
// ---------------------------------------------------------------------------
// 颜色约定（state.atomColor 可选，默认 vmd）
// ---------------------------------------------------------------------------
//   'cpk' —— CPK / Jmol 标准配色：碳=灰 #909090、氮=蓝、氧=红、硫=黄。化学生物领域最通用，
//            与 PyMOL / Chimera / Jmol 的默认一致。
//   'vmd' —— VMD "Name" 风格：碳=青 #00ffff，其余同 CPK。本项目历史默认值，
//            已经出过图的体系切换到 cpk 会变样，故保留为默认（见 VMD_OVERRIDE）。
//
// ---------------------------------------------------------------------------
// 数据可靠性
// ---------------------------------------------------------------------------
//   Z ≤ 103 的 mass / vdw / rcov / en 均取自上述文献值。
//   Z ≥ 104 的超重元素只有理论/外推值，这里给的是「可用近似」——够用于渲染与分析，
//   不要用于发表级的定量讨论。
// ---------------------------------------------------------------------------

/** 列序常量（避免各处硬编码下标） */
const C = {
  Z: 0, sym: 1, name: 2, zh: 3, mass: 4, vdw: 5, rcov: 6,
  val: 7, conf: 8, en: 9, cat: 10, color: 11,
};

// prettier-ignore
const RAW = [
  // Z   sym   name             zh     mass          vdw   rcov  val  conf               EN     cat          color
  [  1, 'H',  'Hydrogen',     '氢',   1.008,        1.20, 0.31,  1, '1s1',             2.20, 'nonmetal',   '#ffffff'],
  [  2, 'He', 'Helium',       '氦',   4.002602,     1.40, 0.28,  2, '1s2',             0.00, 'noble',      '#d9ffff'],
  [  3, 'Li', 'Lithium',      '锂',   6.94,         1.82, 1.28,  1, '2s1',             0.98, 'alkali',     '#cc80ff'],
  [  4, 'Be', 'Beryllium',    '铍',   9.0121831,    1.53, 0.96,  2, '2s2',             1.57, 'alkaline',   '#c2ff00'],
  [  5, 'B',  'Boron',        '硼',   10.81,        1.92, 0.84,  3, '2s2 2p1',         2.04, 'metalloid',  '#ffb5b5'],
  [  6, 'C',  'Carbon',       '碳',   12.011,       1.70, 0.76,  4, '2s2 2p2',         2.55, 'nonmetal',   '#909090'],
  [  7, 'N',  'Nitrogen',     '氮',   14.007,       1.55, 0.71,  5, '2s2 2p3',         3.04, 'nonmetal',   '#3050f8'],
  [  8, 'O',  'Oxygen',       '氧',   15.999,       1.52, 0.66,  6, '2s2 2p4',         3.44, 'nonmetal',   '#ff0d0d'],
  [  9, 'F',  'Fluorine',     '氟',   18.998403163, 1.47, 0.57,  7, '2s2 2p5',         3.98, 'halogen',    '#90e050'],
  [ 10, 'Ne', 'Neon',         '氖',   20.1797,      1.54, 0.58,  8, '2s2 2p6',         0.00, 'noble',      '#b3e3f5'],
  [ 11, 'Na', 'Sodium',       '钠',   22.98976928,  2.27, 1.66,  1, '3s1',             0.93, 'alkali',     '#ab5cf2'],
  [ 12, 'Mg', 'Magnesium',    '镁',   24.305,       1.73, 1.41,  2, '3s2',             1.31, 'alkaline',   '#8aff00'],
  [ 13, 'Al', 'Aluminium',    '铝',   26.9815385,   1.84, 1.21,  3, '3s2 3p1',         1.61, 'post',       '#bfa6a6'],
  [ 14, 'Si', 'Silicon',      '硅',   28.085,       2.10, 1.11,  4, '3s2 3p2',         1.90, 'metalloid',  '#f0c8a0'],
  [ 15, 'P',  'Phosphorus',   '磷',   30.973761998, 1.80, 1.07,  5, '3s2 3p3',         2.19, 'nonmetal',   '#ff8000'],
  [ 16, 'S',  'Sulfur',       '硫',   32.06,        1.80, 1.05,  6, '3s2 3p4',         2.58, 'nonmetal',   '#ffff30'],
  [ 17, 'Cl', 'Chlorine',     '氯',   35.45,        1.75, 1.02,  7, '3s2 3p5',         3.16, 'halogen',    '#1ff01f'],
  [ 18, 'Ar', 'Argon',        '氩',   39.948,       1.88, 1.06,  8, '3s2 3p6',         0.00, 'noble',      '#80d1e3'],
  [ 19, 'K',  'Potassium',    '钾',   39.0983,      2.75, 2.03,  1, '4s1',             0.82, 'alkali',     '#8f40d4'],
  [ 20, 'Ca', 'Calcium',      '钙',   40.078,       2.31, 1.76,  2, '4s2',             1.00, 'alkaline',   '#3dff00'],
  [ 21, 'Sc', 'Scandium',     '钪',   44.955908,    2.15, 1.70,  3, '3d1 4s2',         1.36, 'transition', '#e6e6e6'],
  [ 22, 'Ti', 'Titanium',     '钛',   47.867,       2.11, 1.60,  4, '3d2 4s2',         1.54, 'transition', '#bfc2c7'],
  [ 23, 'V',  'Vanadium',     '钒',   50.9415,      2.07, 1.53,  5, '3d3 4s2',         1.63, 'transition', '#a6a6ab'],
  [ 24, 'Cr', 'Chromium',     '铬',   51.9961,      2.06, 1.39,  6, '3d5 4s1',         1.66, 'transition', '#8a99c7'],
  [ 25, 'Mn', 'Manganese',    '锰',   54.938044,    2.05, 1.39,  7, '3d5 4s2',         1.55, 'transition', '#9c7ac7'],
  [ 26, 'Fe', 'Iron',         '铁',   55.845,       2.04, 1.32,  8, '3d6 4s2',         1.83, 'transition', '#e06633'],
  [ 27, 'Co', 'Cobalt',       '钴',   58.933194,    2.00, 1.26,  9, '3d7 4s2',         1.88, 'transition', '#f090a0'],
  [ 28, 'Ni', 'Nickel',       '镍',   58.6934,      1.97, 1.24, 10, '3d8 4s2',         1.91, 'transition', '#50d050'],
  [ 29, 'Cu', 'Copper',       '铜',   63.546,       1.96, 1.32, 11, '3d10 4s1',        1.90, 'transition', '#c88033'],
  [ 30, 'Zn', 'Zinc',         '锌',   65.38,        2.01, 1.22, 12, '3d10 4s2',        1.65, 'transition', '#7d80b0'],
  [ 31, 'Ga', 'Gallium',      '镓',   69.723,       1.87, 1.22,  3, '4s2 4p1',         1.81, 'post',       '#c28f8f'],
  [ 32, 'Ge', 'Germanium',    '锗',   72.630,       2.11, 1.20,  4, '4s2 4p2',         2.01, 'metalloid',  '#668f8f'],
  [ 33, 'As', 'Arsenic',      '砷',   74.921595,    1.85, 1.19,  5, '4s2 4p3',         2.18, 'metalloid',  '#bd80e3'],
  [ 34, 'Se', 'Selenium',     '硒',   78.971,       1.90, 1.20,  6, '4s2 4p4',         2.55, 'nonmetal',   '#ffa100'],
  [ 35, 'Br', 'Bromine',      '溴',   79.904,       1.85, 1.20,  7, '4s2 4p5',         2.96, 'halogen',    '#a62929'],
  [ 36, 'Kr', 'Krypton',      '氪',   83.798,       2.02, 1.16,  8, '4s2 4p6',         3.00, 'noble',      '#5cb8d1'],
  [ 37, 'Rb', 'Rubidium',     '铷',   85.4678,      3.03, 2.20,  1, '5s1',             0.82, 'alkali',     '#702eb0'],
  [ 38, 'Sr', 'Strontium',    '锶',   87.62,        2.49, 1.95,  2, '5s2',             0.95, 'alkaline',   '#00ff00'],
  [ 39, 'Y',  'Yttrium',      '钇',   88.90584,     2.32, 1.90,  3, '4d1 5s2',         1.22, 'transition', '#94ffff'],
  [ 40, 'Zr', 'Zirconium',    '锆',   91.224,       2.23, 1.75,  4, '4d2 5s2',         1.33, 'transition', '#94e0e0'],
  [ 41, 'Nb', 'Niobium',      '铌',   92.90637,     2.18, 1.64,  5, '4d4 5s1',         1.60, 'transition', '#73c2c9'],
  [ 42, 'Mo', 'Molybdenum',   '钼',   95.95,        2.17, 1.54,  6, '4d5 5s1',         2.16, 'transition', '#54b5b5'],
  [ 43, 'Tc', 'Technetium',   '锝',   98.0,         2.16, 1.47,  7, '4d5 5s2',         1.90, 'transition', '#3b9e9e'],
  [ 44, 'Ru', 'Ruthenium',    '钌',   101.07,       2.13, 1.46,  8, '4d7 5s1',         2.20, 'transition', '#248f8f'],
  [ 45, 'Rh', 'Rhodium',      '铑',   102.90550,    2.10, 1.42,  9, '4d8 5s1',         2.28, 'transition', '#0a7d8c'],
  [ 46, 'Pd', 'Palladium',    '钯',   106.42,       2.05, 1.39, 10, '4d10',            2.20, 'transition', '#006985'],
  [ 47, 'Ag', 'Silver',       '银',   107.8682,     2.03, 1.45, 11, '4d10 5s1',        1.93, 'transition', '#c0c0c0'],
  [ 48, 'Cd', 'Cadmium',      '镉',   112.414,      2.18, 1.44, 12, '4d10 5s2',        1.69, 'transition', '#ffd98f'],
  [ 49, 'In', 'Indium',       '铟',   114.818,      1.93, 1.42,  3, '5s2 5p1',         1.78, 'post',       '#a67573'],
  [ 50, 'Sn', 'Tin',          '锡',   118.710,      2.17, 1.39,  4, '5s2 5p2',         1.96, 'post',       '#668080'],
  [ 51, 'Sb', 'Antimony',     '锑',   121.760,      2.06, 1.39,  5, '5s2 5p3',         2.05, 'metalloid',  '#9e63b5'],
  [ 52, 'Te', 'Tellurium',    '碲',   127.60,       2.06, 1.38,  6, '5s2 5p4',         2.10, 'metalloid',  '#d47a00'],
  [ 53, 'I',  'Iodine',       '碘',   126.90447,    1.98, 1.39,  7, '5s2 5p5',         2.66, 'halogen',    '#940094'],
  [ 54, 'Xe', 'Xenon',        '氙',   131.293,      2.16, 1.40,  8, '5s2 5p6',         2.60, 'noble',      '#429eb0'],
  [ 55, 'Cs', 'Caesium',      '铯',   132.90545196, 3.43, 2.44,  1, '6s1',             0.79, 'alkali',     '#57178f'],
  [ 56, 'Ba', 'Barium',       '钡',   137.327,      2.68, 2.15,  2, '6s2',             0.89, 'alkaline',   '#00c900'],
  [ 57, 'La', 'Lanthanum',    '镧',   138.90547,    2.43, 2.07,  3, '5d1 6s2',         1.10, 'lanthanide', '#70d4ff'],
  [ 58, 'Ce', 'Cerium',       '铈',   140.116,      2.42, 2.04,  4, '4f1 5d1 6s2',     1.12, 'lanthanide', '#ffffc7'],
  [ 59, 'Pr', 'Praseodymium', '镨',   140.90766,    2.40, 2.03,  5, '4f3 6s2',         1.13, 'lanthanide', '#d9ffc7'],
  [ 60, 'Nd', 'Neodymium',    '钕',   144.242,      2.39, 2.01,  6, '4f4 6s2',         1.14, 'lanthanide', '#c7ffc7'],
  [ 61, 'Pm', 'Promethium',   '钷',   145.0,        2.38, 1.99,  7, '4f5 6s2',         1.13, 'lanthanide', '#a3ffc7'],
  [ 62, 'Sm', 'Samarium',     '钐',   150.36,       2.36, 1.98,  8, '4f6 6s2',         1.17, 'lanthanide', '#8fffc7'],
  [ 63, 'Eu', 'Europium',     '铕',   151.964,      2.35, 1.98,  9, '4f7 6s2',         1.20, 'lanthanide', '#61ffc7'],
  [ 64, 'Gd', 'Gadolinium',   '钆',   157.25,       2.34, 1.96, 10, '4f7 5d1 6s2',     1.20, 'lanthanide', '#45ffc7'],
  [ 65, 'Tb', 'Terbium',      '铽',   158.92535,    2.33, 1.94, 11, '4f9 6s2',         1.20, 'lanthanide', '#30ffc7'],
  [ 66, 'Dy', 'Dysprosium',   '镝',   162.500,      2.31, 1.92, 12, '4f10 6s2',        1.22, 'lanthanide', '#1fffc7'],
  [ 67, 'Ho', 'Holmium',      '钬',   164.93033,    2.30, 1.92, 13, '4f11 6s2',        1.23, 'lanthanide', '#00ff9c'],
  [ 68, 'Er', 'Erbium',       '铒',   167.259,      2.29, 1.89, 14, '4f12 6s2',        1.24, 'lanthanide', '#00e675'],
  [ 69, 'Tm', 'Thulium',      '铥',   168.93422,    2.27, 1.90, 15, '4f13 6s2',        1.25, 'lanthanide', '#00d452'],
  [ 70, 'Yb', 'Ytterbium',    '镱',   173.045,      2.26, 1.87, 16, '4f14 6s2',        1.10, 'lanthanide', '#00bf38'],
  [ 71, 'Lu', 'Lutetium',     '镥',   174.9668,     2.24, 1.87, 17, '4f14 5d1 6s2',    1.27, 'lanthanide', '#00ab24'],
  [ 72, 'Hf', 'Hafnium',      '铪',   178.49,       2.23, 1.75,  4, '5d2 6s2',         1.30, 'transition', '#4dc2ff'],
  [ 73, 'Ta', 'Tantalum',     '钽',   180.94788,    2.22, 1.70,  5, '5d3 6s2',         1.50, 'transition', '#4da6ff'],
  [ 74, 'W',  'Tungsten',     '钨',   183.84,       2.21, 1.62,  6, '5d4 6s2',         2.36, 'transition', '#2194d6'],
  [ 75, 'Re', 'Rhenium',      '铼',   186.207,      2.20, 1.51,  7, '5d5 6s2',         1.90, 'transition', '#267dab'],
  [ 76, 'Os', 'Osmium',       '锇',   190.23,       2.20, 1.44,  8, '5d6 6s2',         2.20, 'transition', '#266696'],
  [ 77, 'Ir', 'Iridium',      '铱',   192.217,      2.20, 1.41,  9, '5d7 6s2',         2.20, 'transition', '#175487'],
  [ 78, 'Pt', 'Platinum',     '铂',   195.084,      2.13, 1.36, 10, '5d9 6s1',         2.28, 'transition', '#d0d0e0'],
  [ 79, 'Au', 'Gold',         '金',   196.966569,   2.14, 1.36, 11, '5d10 6s1',        2.54, 'transition', '#ffd123'],
  [ 80, 'Hg', 'Mercury',      '汞',   200.592,      2.23, 1.32, 12, '5d10 6s2',        2.00, 'transition', '#b8b8d0'],
  [ 81, 'Tl', 'Thallium',     '铊',   204.38,       1.96, 1.45,  3, '6s2 6p1',         1.62, 'post',       '#a6544d'],
  [ 82, 'Pb', 'Lead',         '铅',   207.2,        2.02, 1.46,  4, '6s2 6p2',         1.87, 'post',       '#575961'],
  [ 83, 'Bi', 'Bismuth',      '铋',   208.98040,    2.07, 1.48,  5, '6s2 6p3',         2.02, 'post',       '#9e4fb5'],
  [ 84, 'Po', 'Polonium',     '钋',   209.0,        1.97, 1.40,  6, '6s2 6p4',         2.00, 'post',       '#ab5c00'],
  [ 85, 'At', 'Astatine',     '砹',   210.0,        2.02, 1.50,  7, '6s2 6p5',         2.20, 'halogen',    '#754f45'],
  [ 86, 'Rn', 'Radon',        '氡',   222.0,        2.20, 1.50,  8, '6s2 6p6',         2.20, 'noble',      '#428296'],
  [ 87, 'Fr', 'Francium',     '钫',   223.0,        3.48, 2.60,  1, '7s1',             0.70, 'alkali',     '#420066'],
  [ 88, 'Ra', 'Radium',       '镭',   226.0,        2.83, 2.21,  2, '7s2',             0.90, 'alkaline',   '#007d00'],
  [ 89, 'Ac', 'Actinium',     '锕',   227.0,        2.60, 2.15,  3, '6d1 7s2',         1.10, 'actinide',   '#70abfa'],
  [ 90, 'Th', 'Thorium',      '钍',   232.0377,     2.37, 2.06,  4, '6d2 7s2',         1.30, 'actinide',   '#00baff'],
  [ 91, 'Pa', 'Protactinium', '镤',   231.03588,    2.43, 2.00,  5, '5f2 6d1 7s2',     1.50, 'actinide',   '#00a1ff'],
  [ 92, 'U',  'Uranium',      '铀',   238.02891,    2.41, 1.96,  6, '5f3 6d1 7s2',     1.38, 'actinide',   '#008fff'],
  [ 93, 'Np', 'Neptunium',    '镎',   237.0,        2.39, 1.90,  7, '5f4 6d1 7s2',     1.36, 'actinide',   '#0080ff'],
  [ 94, 'Pu', 'Plutonium',    '钚',   244.0,        2.43, 1.87,  8, '5f6 7s2',         1.28, 'actinide',   '#006bff'],
  [ 95, 'Am', 'Americium',    '镅',   243.0,        2.44, 1.80,  9, '5f7 7s2',         1.13, 'actinide',   '#545cf2'],
  [ 96, 'Cm', 'Curium',       '锔',   247.0,        2.45, 1.69, 10, '5f7 6d1 7s2',     1.28, 'actinide',   '#785ce3'],
  [ 97, 'Bk', 'Berkelium',    '锫',   247.0,        2.44, 1.68, 11, '5f9 7s2',         1.30, 'actinide',   '#8a4fe3'],
  [ 98, 'Cf', 'Californium',  '锎',   251.0,        2.45, 1.68, 12, '5f10 7s2',        1.30, 'actinide',   '#a136d4'],
  [ 99, 'Es', 'Einsteinium',  '锿',   252.0,        2.45, 1.65, 13, '5f11 7s2',        1.30, 'actinide',   '#b31fd4'],
  [100, 'Fm', 'Fermium',      '镄',   257.0,        2.45, 1.67, 14, '5f12 7s2',        1.30, 'actinide',   '#b31fba'],
  [101, 'Md', 'Mendelevium',  '钔',   258.0,        2.46, 1.73, 15, '5f13 7s2',        1.30, 'actinide',   '#b30da6'],
  [102, 'No', 'Nobelium',     '锘',   259.0,        2.46, 1.76, 16, '5f14 7s2',        1.30, 'actinide',   '#bd0d87'],
  [103, 'Lr', 'Lawrencium',   '铹',   266.0,        2.46, 1.61, 17, '5f14 7s2 7p1',    1.30, 'actinide',   '#c70066'],
  [104, 'Rf', 'Rutherfordium','',     267.0,        2.44, 1.57,  4, '6d2 7s2',         0.00, 'transition', '#cc0059'],
  [105, 'Db', 'Dubnium',      '',     268.0,        2.44, 1.49,  5, '6d3 7s2',         0.00, 'transition', '#d1004f'],
  [106, 'Sg', 'Seaborgium',   '',     269.0,        2.45, 1.43,  6, '6d4 7s2',         0.00, 'transition', '#d90045'],
  [107, 'Bh', 'Bohrium',      '',     270.0,        2.44, 1.41,  7, '6d5 7s2',         0.00, 'transition', '#e00038'],
  [108, 'Hs', 'Hassium',      '',     269.0,        2.45, 1.34,  8, '6d6 7s2',         0.00, 'transition', '#e6002e'],
  [109, 'Mt', 'Meitnerium',   '',     278.0,        2.44, 1.29,  9, '6d7 7s2',         0.00, 'transition', '#eb0026'],
  [110, 'Ds', 'Darmstadtium', '',     281.0,        2.45, 1.28, 10, '6d8 7s2',         0.00, 'transition', '#ed0023'],
  [111, 'Rg', 'Roentgenium',  '',     282.0,        2.44, 1.21, 11, '6d9 7s2',         0.00, 'transition', '#f00021'],
  [112, 'Cn', 'Copernicium',  '',     285.0,        2.45, 1.22, 12, '6d10 7s2',        0.00, 'transition', '#f2001f'],
  [113, 'Nh', 'Nihonium',     '',     286.0,        2.44, 1.36,  3, '7s2 7p1',         0.00, 'post',       '#f3001e'],
  [114, 'Fl', 'Flerovium',    '',     289.0,        2.45, 1.43,  4, '7s2 7p2',         0.00, 'post',       '#f4001c'],
  [115, 'Mc', 'Moscovium',    '',     290.0,        2.44, 1.62,  5, '7s2 7p3',         0.00, 'post',       '#f5001a'],
  [116, 'Lv', 'Livermorium',  '',     293.0,        2.45, 1.75,  6, '7s2 7p4',         0.00, 'post',       '#f60018'],
  [117, 'Ts', 'Tennessine',   '',     294.0,        2.44, 1.65,  7, '7s2 7p5',         0.00, 'halogen',    '#f70016'],
  [118, 'Og', 'Oganesson',    '',     294.0,        2.45, 1.57,  8, '7s2 7p6',         0.00, 'noble',      '#f80014'],
];

// ---------------------------------------------------------------------------
// VMD "Name" 配色覆盖（只有碳与 CPK 差别明显，其余沿用 CPK）
// 取值即本项目 v1.0.0 之前硬编码调好的那 10 个元素，**改了会让已出图变样**。
// ---------------------------------------------------------------------------
const VMD_OVERRIDE = {
  1:  [1.00, 1.00, 1.00],   // H  白
  5:  [1.00, 0.71, 0.71],   // B  粉
  6:  [0.00, 1.00, 1.00],   // C  青（VMD 风格标志色）
  7:  [0.15, 0.30, 1.00],   // N  蓝
  8:  [1.00, 0.15, 0.15],   // O  红
  9:  [0.30, 0.90, 0.30],   // F  绿
  11: [0.55, 0.16, 0.85],   // Na 紫
  15: [1.00, 0.55, 0.10],   // P  橙
  16: [1.00, 0.90, 0.20],   // S  黄
  17: [0.20, 0.90, 0.20],   // Cl 绿
};

/** '#rrggbb' → [r,g,b]（0..1） */
function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// ---------------------------------------------------------------------------
// 建表：EL[Z] / BY_SYMBOL[sym] / Z_OF[sym]
// ---------------------------------------------------------------------------

/** Z → 元素对象（1..118 连续，无空洞） */
export const EL = Object.create(null);
/** 元素符号 → 元素对象（含大小写容错别名） */
export const BY_SYMBOL = Object.create(null);
/** 元素符号 → Z */
export const Z_OF = Object.create(null);

for (const r of RAW) {
  const cpk = hexToRgb(r[C.color]);
  const el = {
    Z: r[C.Z],
    sym: r[C.sym],
    name: r[C.name],
    zh: r[C.zh],
    mass: r[C.mass],
    vdw: r[C.vdw],
    rcov: r[C.rcov],
    val: r[C.val],
    conf: r[C.conf],
    en: r[C.en],
    cat: r[C.cat],
    colorHex: r[C.color],
    color: { cpk, vmd: VMD_OVERRIDE[r[C.Z]] || cpk },
    // 下面几项依赖 Z，统一由 derive() 补齐（group/period/block/ionic）
    group: 0, period: 0, block: '',
    ionic: false,
  };
  EL[el.Z] = el;
  BY_SYMBOL[el.sym] = el;
  Z_OF[el.sym] = el.Z;
}

/** 未知元素兜底（灰色 X）。字段与真元素一致，取值保守，保证下游不用判空。 */
export const DEF_EL = {
  Z: 0, sym: 'X', name: 'Unknown', zh: '未知', mass: 0,
  vdw: 1.70, rcov: 0.77, val: 0, conf: '', en: 0, cat: 'unknown',
  colorHex: '#999999',
  color: { cpk: [0.60, 0.60, 0.60], vmd: [0.60, 0.60, 0.60] },
  group: 0, period: 0, block: '', ionic: false,
};

// ---------------------------------------------------------------------------
// 派生字段：族 / 周期 / 区 / 是否离子性
// ---------------------------------------------------------------------------

/** 周期（1..7） */
function periodOf(Z) {
  if (Z <= 2) return 1;
  if (Z <= 10) return 2;
  if (Z <= 18) return 3;
  if (Z <= 36) return 4;
  if (Z <= 54) return 5;
  if (Z <= 86) return 6;
  return 7;
}

/** 族（1..18；镧系/锕系记 3） */
function groupOf(Z) {
  const p = periodOf(Z);
  if (p === 1) return Z === 1 ? 1 : 18;
  if (p <= 3) {                       // 2、3 周期只有 8 个主族
    const i = Z - (p === 2 ? 2 : 10);  // 1..8
    return i <= 2 ? i : i + 10;        // 3..10 → 13..18
  }
  if (p === 4) return Z - 18;          // 19→1 … 36→18
  if (p === 5) return Z - 36;          // 37→1 … 54→18
  if (p === 6) {
    if (Z <= 56) return Z - 54;        // 55→1, 56→2
    if (Z <= 71) return 3;             // 镧系
    return Z - 68;                     // 72→4 … 86→18
  }
  if (Z <= 88) return Z - 86;          // 87→1, 88→2
  if (Z <= 103) return 3;              // 锕系
  return Z - 100;                      // 104→4 … 118→18
}

/** 区（s/p/d/f） */
function blockOf(Z, el) {
  if (el.cat === 'lanthanide' || el.cat === 'actinide') return 'f';
  const g = groupOf(Z);
  if (g <= 2) return 's';
  if (g >= 13) return 'p';
  return 'd';
}

// 碱金属 + 碱土金属：在溶剂化物/电解液里以离子形式存在，默认**不当作共价键**。
// 铍(4) 例外：Be 的化合物以共价为主（BeH₂、BeCl₂），排除掉会导致整个分子画不出键。
const IONIC_Z = [3, 11, 19, 37, 55, 87, 12, 20, 38, 56, 88];

for (const Z in EL) {
  const el = EL[Z];
  el.period = periodOf(el.Z);
  el.group = groupOf(el.Z);
  el.block = blockOf(el.Z, el);
}
/** 碱金属 + 碱土金属（除 Be）的原子序数集合 */
export const IONIC = new Set(IONIC_Z);
for (const Z of IONIC_Z) if (EL[Z]) EL[Z].ionic = true;

// ---------------------------------------------------------------------------
// 取值函数（带兜底，永不返回 undefined）
// ---------------------------------------------------------------------------

/** Z → 元素对象；未知返回 DEF_EL（灰 X） */
export function elOf(Z) { return EL[Z] || DEF_EL; }

/** 元素符号 → Z；未知返回 0 */
export function zOfSymbol(sym) { return Z_OF[sym] || 0; }

/** Z → 元素符号；未知返回 'X' */
export function symbolOfZ(Z) { const e = EL[Z]; return e ? e.sym : 'X'; }

/** Z → 中文名；未知或超重元素返回符号 */
export function nameZhOfZ(Z) { const e = EL[Z]; return (e && e.zh) || symbolOfZ(Z); }

/** Z → 相对原子质量；未知返回 0 */
export function massOfZ(Z) { const e = EL[Z]; return e ? e.mass : 0; }

/** Z → 范德华半径 (Å) */
export function vdwOfZ(Z) { const e = EL[Z]; return e ? e.vdw : DEF_EL.vdw; }

/** Z → 共价半径 (Å) */
export function rcovOfZ(Z) { const e = EL[Z]; return e ? e.rcov : DEF_EL.rcov; }

/** Z → 价电子数 */
export function valenceOfZ(Z) { const e = EL[Z]; return e ? e.val : 0; }

/** Z → 价电子构型（ASCII） */
export function confOfZ(Z) { const e = EL[Z]; return e ? e.conf : ''; }

/** Z → Pauling 电负性；无可信值返回 0 */
export function enOfZ(Z) { const e = EL[Z]; return e ? e.en : 0; }

/** Z → 分类代码（alkali / halogen / transition …） */
export function categoryOfZ(Z) { const e = EL[Z]; return e ? e.cat : 'unknown'; }

/**
 * 球棍式里的球半径（Å）。
 * 不是 vdW×系数 —— 这是逐元素调过的「视觉半径」，对齐 VMD 成品观感：
 * H 明显小、P/S 略大、重原子不会因为 rcov 大就把分子挤爆。
 * 未单独调过的元素按共价半径换算并夹在合理区间。
 */
const BALL_R = { 1: 0.20, 5: 0.30, 6: 0.30, 7: 0.30, 8: 0.30, 9: 0.28, 11: 0.28, 15: 0.33, 16: 0.33, 17: 0.31 };
export const BALL_DEFAULT = 0.30;
export function ballRadius(Z) {
  if (BALL_R[Z] !== undefined) return BALL_R[Z];
  const r = rcovOfZ(Z);
  return Math.min(0.40, Math.max(0.20, 0.12 + 0.22 * r));
}

/** 原子颜色 → [r,g,b]（0..1，sRGB）；scheme = 'vmd' | 'cpk' */
export function colorOf(Z, scheme) {
  const el = EL[Z] || DEF_EL;
  return (scheme === 'cpk') ? el.color.cpk : el.color.vmd;
}

/** 原子颜色 → '#rrggbb' */
export function colorHexOf(Z, scheme) {
  if (scheme === 'cpk' || !VMD_OVERRIDE[Z]) return elOf(Z).colorHex;
  const c = VMD_OVERRIDE[Z];
  const h = v => Math.round(v * 255).toString(16).padStart(2, '0');
  return `#${h(c[0])}${h(c[1])}${h(c[2])}`;
}

// ---------------------------------------------------------------------------
// 成键判据（默认值集中在这里，改行为只改这一处）
// ---------------------------------------------------------------------------
//
// 判据：min < d < scale × (rcov_i + rcov_j)，且两端都不是碱/碱土金属（Be 除外）。
//
// 为什么用共价半径和而不是 vdW 和：vdW 和大约是共价键长的 1.6–1.9 倍，
// 用它当上限会把「非键接触」全判成键（尤其 Na⁺…O 这类溶剂化接触），
// 分子会被几百根棍糊成一团。
//
// 为什么排除碱/碱土金属：溶剂化团簇里 Na⁺…O 距离 2.3–2.4 Å，恰好落在
// C–O 之类的判据区间里，但它们不是共价键。真实配位作用由等值面/ESP 图表达。
//
// scale = 1.15 的校验（Cordero rcov 下，阈值 = scale × 共价半径和）：
//   C–C 1.52×1.15=1.75 ≥ 单键 1.54 ✓  C–O 1.42×1.15=1.63 ≥ 1.43 ✓
//   C–N 1.47×1.15=1.69 ≥ 1.47 ✓      O–H 0.97×1.15=1.12 ≥ 0.96 ✓
//   C–S 1.81×1.15=2.08 ≥ 1.82 ✓      P–O 1.73×1.15=2.00 ≥ 1.60 ✓
// 长金属–金属键（Fe–Fe 2.48 vs 阈值 2.89）也能覆盖。
// 1.15 比 1.05 宽容约 10%：主要照顾「弱配位 / 氢键 / 拉长的金属–配体键」这类偏长的接触；
// 仍未接近 vdW 接触距离（如 C···C ≈ 3.4 Å），不会把非键接触糊成键。
/** H–H 专用成键上限 (Å)：Cordero 0.31×1.15=0.713 短于真实 H2 0.74–0.80 */
export const H_H_BOND_MAX = 0.85;

export const BOND = {
  /** 下限 (Å)：排除重合/近似重合的副本（周期镜像坐标写错时的典型症状就是一堆伪键） */
  min: 0.35,
  /** 上限系数：d < scale × (rcov_i + rcov_j) */
  scale: 1.15,
  /** 是否排除碱/碱土金属（Be 除外） */
  ionicExcluded: true,
};

/**
 * 默认成键判据。
 * @param {number} Zi 原子序数
 * @param {number} Zj 原子序数
 * @param {number} d  间距 (Å)
 * @param {{min?:number, scale?:number, ionic?:boolean}} [opts] 覆盖默认值；ionic=false 表示连离子性接触也算
 * @returns {boolean}
 */
const METAL_CATS = new Set(['alkali', 'alkaline', 'transition', 'post', 'lanthanide', 'actinide']);
const isFBlock = z => (z >= 57 && z <= 71) || (z >= 89 && z <= 103);

export function shouldBond(Zi, Zj, d, opts) {
  const o = opts || BOND;
  const min = (o.min !== undefined) ? o.min : BOND.min;
  const scale = (o.scale !== undefined) ? o.scale : BOND.scale;
  const excl = (o.ionic !== undefined) ? o.ionic : BOND.ionicExcluded;
  if (excl && (IONIC.has(Zi) || IONIC.has(Zj))) return false;
  // 镧系/锕系在氧化物、卤化物等离子晶体里是阳离子，Tb···Tb / Tb···Nb 这种距离只是
  // 晶格接触，不是化学键；但 Tb–O、Tb–C 等仍正常按距离判。仅当两端都是金属时排除。
  if ((isFBlock(Zi) || isFBlock(Zj))
      && METAL_CATS.has(categoryOfZ(Zi)) && METAL_CATS.has(categoryOfZ(Zj))) return false;
  // 含阴离子的结构里，金属–金属只有明显短于共价半径和才算真正的金属键；
  // 避免把离子晶体中的阳离子–阳离子晶格接触画成棍（如 TbNbO4 的 Nb–Nb 3.49 Å）。
  if (o.anion && METAL_CATS.has(categoryOfZ(Zi)) && METAL_CATS.has(categoryOfZ(Zj))
      && d >= 0.98 * (rcovOfZ(Zi) + rcovOfZ(Zj))) return false;
  let cut = scale * (rcovOfZ(Zi) + rcovOfZ(Zj));
  // H 的 Cordero 共价半径 0.31 Å ×1.15 = 0.713 Å，短于真实 H2 键长 0.74–0.80 Å；
  // 单独给 H–H 一个 0.85 Å 下限，既覆盖 H2，又远低于水分子内/分子间 H···H（>1.4 Å）。
  if (Zi === 1 && Zj === 1) cut = Math.max(cut, H_H_BOND_MAX);
  return d > min && d < cut;
}

/** 两元素共价半径和 (Å) */
export function covalentSum(Zi, Zj) { return rcovOfZ(Zi) + rcovOfZ(Zj); }

/** 两元素的最大成键距离 (Å) */
export function maxBondLength(Zi, Zj, scale) {
  const cut = ((scale === undefined) ? BOND.scale : scale) * covalentSum(Zi, Zj);
  return (Zi === 1 && Zj === 1) ? Math.max(cut, H_H_BOND_MAX) : cut;
}

// ---------------------------------------------------------------------------
// 汇总类工具（未来「化学式 / 分子量 / 统计」都会用到）
// ---------------------------------------------------------------------------

/** 分子量（相对原子质量之和）；atoms 为 [{Z}] */
export function formulaWeight(atoms) {
  let m = 0;
  for (const a of (atoms || [])) m += massOfZ(a.Z);
  return m;
}

/** 元素组成统计：{ 'C': 12, 'H': 22, … }（按 Z 升序） */
export function composition(atoms) {
  const cnt = new Map();
  for (const a of (atoms || [])) {
    const Z = a.Z || 0;
    cnt.set(Z, (cnt.get(Z) || 0) + 1);
  }
  const out = {};
  for (const Z of [...cnt.keys()].sort((p, q) => p - q)) out[symbolOfZ(Z)] = cnt.get(Z);
  return out;
}

/** Hill 式化学式：C 优先、H 次之、其余按字母序（无 C 时全部按字母序） */
export function hillFormula(atoms) {
  const c = composition(atoms);
  const keys = Object.keys(c);
  const hasC = keys.includes('C');
  keys.sort((a, b) => {
    if (hasC) {
      if (a === 'C') return -1;
      if (b === 'C') return 1;
      if (a === 'H') return -1;
      if (b === 'H') return 1;
    }
    return a.localeCompare(b);
  });
  return keys.map(k => (c[k] === 1 ? k : k + c[k])).join('');
}

/** 价电子构型渲染成上标形式：'2s2 2p4' → '2s²2p⁴'（仅用于显示） */
const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
export function fmtConf(conf) {
  return String(conf || '').replace(/([spdf])(\d+)/g,
    (_, l, n) => l + [...n].map(d => SUP[d] || d).join(''));
}

/** 一行人读摘要（状态栏 / 调试 / chat 上下文都能直接用） */
export function describe(Z) {
  const e = elOf(Z);
  if (!e.Z) return `Z=${Z}（未知元素）`;
  const zh = e.zh ? ` ${e.zh}` : '';
  return `${e.sym}${zh} (Z=${e.Z}, ${e.mass} u, rcov ${e.rcov} Å, vdW ${e.vdw} Å, ` +
         `价电子 ${e.val} [${e.conf}], EN ${e.en || '—'}, ${e.cat}, 第${e.period}周期 第${e.group}族 ${e.block}区)`;
}

// ---------------------------------------------------------------------------
// 自检（tools/selftest.mjs 会调；运行时也可从控制台 __viewer 之外手动跑）
// ---------------------------------------------------------------------------
/**
 * 校验表的完整性。返回 { ok, errors[] }。
 * 检查项：Z 连续 1..118、符号唯一且大小写规范、质量递增、vdW > rcov、颜色合法、构型可解析。
 */
export function validateTable() {
  const errors = [];
  const seenSym = new Map();
  let prevMass = 0;
  for (let Z = 1; Z <= 118; Z++) {
    const e = EL[Z];
    if (!e) { errors.push(`缺少 Z=${Z}`); continue; }
    if (e.Z !== Z) errors.push(`Z 不一致：EL[${Z}].Z=${e.Z}`);
    if (!/^[A-Z][a-z]?$/.test(e.sym)) errors.push(`Z=${Z} 符号不规范：${e.sym}`);
    if (seenSym.has(e.sym)) errors.push(`符号重复：${e.sym}（Z=${seenSym.get(e.sym)} 与 ${Z}）`);
    seenSym.set(e.sym, Z);
    if (!(e.mass > 0)) errors.push(`Z=${Z} 质量无效：${e.mass}`);
    // 相对原子质量**并非**随 Z 单调递增（Ar>K、Co>Ni、Te>I、Th>Pa、U>Np、Pu>Am 都是著名的周期表异常），
    // 所以只能查「大体随 Z 增长 + 不出现数量级错位」，不能要求严格递增。
    const lo = Math.max(1, Z * 0.4), hi = Z * 3.2 + 2;
    if (e.mass < lo || e.mass > hi) errors.push(`Z=${Z} 质量越界：${e.mass}（应在 ${lo.toFixed(1)}..${hi.toFixed(1)}）`);
    if (Z <= 103) {
      if (e.mass < prevMass - 3) errors.push(`Z=${Z} 质量倒退过多：${e.mass} < ${prevMass}`);
      prevMass = Math.max(prevMass, e.mass);
    }
    if (!(e.vdw > e.rcov)) errors.push(`Z=${Z} vdW(${e.vdw}) 应大于 rcov(${e.rcov})`);
    if (!/^#[0-9a-f]{6}$/.test(e.colorHex)) errors.push(`Z=${Z} 颜色非法：${e.colorHex}`);
    for (const k of ['cpk', 'vmd']) {
      const c = e.color[k];
      if (!c || c.length !== 3 || c.some(v => !(v >= 0 && v <= 1))) errors.push(`Z=${Z} ${k} 颜色越界`);
    }
    if (!e.conf) errors.push(`Z=${Z} 缺价电子构型`);
    else if (!/^([1-7][spdf]\d+( )?)+$/.test(e.conf)) errors.push(`Z=${Z} 构型格式异常：${e.conf}`);
    if (e.val < 1 || e.val > 17) errors.push(`Z=${Z} 价电子数异常：${e.val}`);
    if (!e.period || !e.group || !e.block) errors.push(`Z=${Z} 周期/族/区缺失`);
  }
  return { ok: errors.length === 0, count: Object.keys(EL).length, errors };
}

/** 表规模摘要（给 chat 上下文 / 调试用） */
export function tableSummary() {
  const byCat = {};
  for (const Z in EL) { const c = EL[Z].cat; byCat[c] = (byCat[c] || 0) + 1; }
  return { elements: Object.keys(EL).length, byCategory: byCat, bond: { ...BOND }, ionicCount: IONIC.size };
}

// 兼容旧入口：早期代码里叫 SYMBOL_TO_Z
export const SYMBOL_TO_Z = Z_OF;
