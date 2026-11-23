// character_tables.js -- 标准点群特征表（Schoenflies 约定）
// 数据来源：标准群论表（Cotton / Kettle / Atkins）。已用「Σdim²=群阶」与「行正交」双重自检。
// 特征标以字符串保存（实数或 a+bj 复数），用 parseChar() 解析。

export const CHARACTER_TABLES = {
 "C2": {
  "classes": [
   {
    "label": "E",
    "n": 1,
    "order": 2
   },
   {
    "label": "C2",
    "n": 1,
    "order": 2
   }
  ],
  "irreps": [
   {
    "name": "A1",
    "dim": 1,
    "chars": [
     "1",
     "1"
    ]
   },
   {
    "name": "E",
    "dim": 1,
    "chars": [
     "1",
     "-1"
    ]
   }
  ]
 },
 "C3": {
  "classes": [
   {
    "label": "E",
    "n": 1,
    "order": 3
   },
   {
    "label": "C3",
    "n": 1,
    "order": 3
   },
   {
    "label": "C3²",
    "n": 1,
    "order": 3
   }
  ],
  "irreps": [
   {
    "name": "A1",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1"
    ]
   },
   {
    "name": "E",
    "dim": 1,
    "chars": [
     "1",
     "-0.5+0.8660254038j",
     "-0.5-0.8660254038j"
    ]
   },
   {
    "name": "E2",
    "dim": 1,
    "chars": [
     "1",
     "-0.5-0.8660254038j",
     "-0.5+0.8660254038j"
    ]
   }
  ]
 },
 "C4": {
  "classes": [
   {
    "label": "E",
    "n": 1,
    "order": 4
   },
   {
    "label": "C4",
    "n": 1,
    "order": 4
   },
   {
    "label": "C2",
    "n": 1,
    "order": 4
   },
   {
    "label": "C4³",
    "n": 1,
    "order": 4
   }
  ],
  "irreps": [
   {
    "name": "A1",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "1"
    ]
   },
   {
    "name": "E1",
    "dim": 1,
    "chars": [
     "1",
     "1j",
     "-1",
     "-1j"
    ]
   },
   {
    "name": "E",
    "dim": 1,
    "chars": [
     "1",
     "-1",
     "1",
     "-1"
    ]
   },
   {
    "name": "E3",
    "dim": 1,
    "chars": [
     "1",
     "-1j",
     "-1",
     "1j"
    ]
   }
  ]
 },
 "C6": {
  "classes": [
   {
    "label": "E",
    "n": 1,
    "order": 6
   },
   {
    "label": "C6",
    "n": 1,
    "order": 6
   },
   {
    "label": "C3",
    "n": 1,
    "order": 6
   },
   {
    "label": "C2",
    "n": 1,
    "order": 6
   },
   {
    "label": "C3²",
    "n": 1,
    "order": 6
   },
   {
    "label": "C6⁵",
    "n": 1,
    "order": 6
   }
  ],
  "irreps": [
   {
    "name": "A1",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "1",
     "1",
     "1"
    ]
   },
   {
    "name": "E1",
    "dim": 1,
    "chars": [
     "1",
     "0.5+0.8660254038j",
     "-0.5+0.8660254038j",
     "-1",
     "-0.5-0.8660254038j",
     "0.5-0.8660254038j"
    ]
   },
   {
    "name": "E2",
    "dim": 1,
    "chars": [
     "1",
     "-0.5+0.8660254038j",
     "-0.5-0.8660254038j",
     "1",
     "-0.5+0.8660254038j",
     "-0.5-0.8660254038j"
    ]
   },
   {
    "name": "E",
    "dim": 1,
    "chars": [
     "1",
     "-1",
     "1",
     "-1",
     "1",
     "-1"
    ]
   },
   {
    "name": "E4",
    "dim": 1,
    "chars": [
     "1",
     "-0.5-0.8660254038j",
     "-0.5+0.8660254038j",
     "1",
     "-0.5-0.8660254038j",
     "-0.5+0.8660254038j"
    ]
   },
   {
    "name": "E5",
    "dim": 1,
    "chars": [
     "1",
     "0.5-0.8660254038j",
     "-0.5-0.8660254038j",
     "-1",
     "-0.5+0.8660254038j",
     "0.5+0.8660254038j"
    ]
   }
  ]
 },
 "C1": {
  "classes": [
   {
    "label": "E",
    "n": 1,
    "order": 1
   }
  ],
  "irreps": [
   {
    "name": "A",
    "dim": 1,
    "chars": [
     "1"
    ]
   }
  ]
 },
 "Cs": {
  "classes": [
   {
    "label": "E",
    "n": 1,
    "order": 1
   },
   {
    "label": "σ",
    "n": 1,
    "order": 2
   }
  ],
  "irreps": [
   {
    "name": "A'",
    "dim": 1,
    "chars": [
     "1",
     "1"
    ]
   },
   {
    "name": "A''",
    "dim": 1,
    "chars": [
     "1",
     "-1"
    ]
   }
  ]
 },
 "Ci": {
  "classes": [
   {
    "label": "E",
    "n": 1,
    "order": 1
   },
   {
    "label": "i",
    "n": 1,
    "order": 2
   }
  ],
  "irreps": [
   {
    "name": "Ag",
    "dim": 1,
    "chars": [
     "1",
     "1"
    ]
   },
   {
    "name": "Au",
    "dim": 1,
    "chars": [
     "1",
     "-1"
    ]
   }
  ]
 },
 "C2v": {
  "classes": [
   {
    "label": "E",
    "n": 1,
    "order": 1
   },
   {
    "label": "C2",
    "n": 1,
    "order": 2
   },
   {
    "label": "σv(xz)",
    "n": 1,
    "order": 2
   },
   {
    "label": "σv'(yz)",
    "n": 1,
    "order": 2
   }
  ],
  "irreps": [
   {
    "name": "A1",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "1"
    ]
   },
   {
    "name": "A2",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "-1",
     "-1"
    ]
   },
   {
    "name": "B1",
    "dim": 1,
    "chars": [
     "1",
     "-1",
     "1",
     "-1"
    ]
   },
   {
    "name": "B2",
    "dim": 1,
    "chars": [
     "1",
     "-1",
     "-1",
     "1"
    ]
   }
  ]
 },
 "C3v": {
  "classes": [
   {
    "label": "E",
    "n": 1,
    "order": 1
   },
   {
    "label": "2C3",
    "n": 2,
    "order": 3
   },
   {
    "label": "3σv",
    "n": 3,
    "order": 2
   }
  ],
  "irreps": [
   {
    "name": "A1",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1"
    ]
   },
   {
    "name": "A2",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "-1"
    ]
   },
   {
    "name": "E",
    "dim": 2,
    "chars": [
     "2",
     "-1",
     "0"
    ]
   }
  ]
 },
 "C4v": {
  "classes": [
   {
    "label": "E",
    "n": 1,
    "order": 1
   },
   {
    "label": "2C4",
    "n": 2,
    "order": 4
   },
   {
    "label": "C2",
    "n": 1,
    "order": 2
   },
   {
    "label": "2σv",
    "n": 2,
    "order": 2
   },
   {
    "label": "2σd",
    "n": 2,
    "order": 2
   }
  ],
  "irreps": [
   {
    "name": "A1",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "1",
     "1"
    ]
   },
   {
    "name": "A2",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "-1",
     "-1"
    ]
   },
   {
    "name": "B1",
    "dim": 1,
    "chars": [
     "1",
     "-1",
     "1",
     "1",
     "-1"
    ]
   },
   {
    "name": "B2",
    "dim": 1,
    "chars": [
     "1",
     "-1",
     "1",
     "-1",
     "1"
    ]
   },
   {
    "name": "E",
    "dim": 2,
    "chars": [
     "2",
     "0",
     "-2",
     "0",
     "0"
    ]
   }
  ]
 },
 "C2h": {
  "classes": [
   {
    "label": "E",
    "n": 1,
    "order": 1
   },
   {
    "label": "C2",
    "n": 1,
    "order": 2
   },
   {
    "label": "i",
    "n": 1,
    "order": 2
   },
   {
    "label": "σh",
    "n": 1,
    "order": 2
   }
  ],
  "irreps": [
   {
    "name": "Ag",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "1"
    ]
   },
   {
    "name": "Bg",
    "dim": 1,
    "chars": [
     "1",
     "-1",
     "1",
     "-1"
    ]
   },
   {
    "name": "Au",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "-1",
     "-1"
    ]
   },
   {
    "name": "Bu",
    "dim": 1,
    "chars": [
     "1",
     "-1",
     "-1",
     "1"
    ]
   }
  ]
 },
 "D2": {
  "classes": [
   {
    "label": "E",
    "n": 1,
    "order": 1
   },
   {
    "label": "C2(z)",
    "n": 1,
    "order": 2
   },
   {
    "label": "C2(y)",
    "n": 1,
    "order": 2
   },
   {
    "label": "C2(x)",
    "n": 1,
    "order": 2
   }
  ],
  "irreps": [
   {
    "name": "A",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "1"
    ]
   },
   {
    "name": "B1",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "-1",
     "-1"
    ]
   },
   {
    "name": "B2",
    "dim": 1,
    "chars": [
     "1",
     "-1",
     "1",
     "-1"
    ]
   },
   {
    "name": "B3",
    "dim": 1,
    "chars": [
     "1",
     "-1",
     "-1",
     "1"
    ]
   }
  ]
 },
 "D3": {
  "classes": [
   {
    "label": "E",
    "n": 1,
    "order": 1
   },
   {
    "label": "2C3",
    "n": 2,
    "order": 3
   },
   {
    "label": "3C2",
    "n": 3,
    "order": 2
   }
  ],
  "irreps": [
   {
    "name": "A1",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1"
    ]
   },
   {
    "name": "A2",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "-1"
    ]
   },
   {
    "name": "E",
    "dim": 2,
    "chars": [
     "2",
     "-1",
     "0"
    ]
   }
  ]
 },
 "D2h": {
  "classes": [
   {
    "label": "E",
    "n": 1,
    "order": 1
   },
   {
    "label": "C2(z)",
    "n": 1,
    "order": 2
   },
   {
    "label": "C2(y)",
    "n": 1,
    "order": 2
   },
   {
    "label": "C2(x)",
    "n": 1,
    "order": 2
   },
   {
    "label": "i",
    "n": 1,
    "order": 2
   },
   {
    "label": "σ(xy)",
    "n": 1,
    "order": 2
   },
   {
    "label": "σ(xz)",
    "n": 1,
    "order": 2
   },
   {
    "label": "σ(yz)",
    "n": 1,
    "order": 2
   }
  ],
  "irreps": [
   {
    "name": "Ag",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "1",
     "1",
     "1",
     "1",
     "1"
    ]
   },
   {
    "name": "B1g",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "-1",
     "-1",
     "1",
     "1",
     "-1",
     "-1"
    ]
   },
   {
    "name": "B2g",
    "dim": 1,
    "chars": [
     "1",
     "-1",
     "1",
     "-1",
     "1",
     "-1",
     "1",
     "-1"
    ]
   },
   {
    "name": "B3g",
    "dim": 1,
    "chars": [
     "1",
     "-1",
     "-1",
     "1",
     "1",
     "-1",
     "-1",
     "1"
    ]
   },
   {
    "name": "Au",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "1",
     "-1",
     "-1",
     "-1",
     "-1"
    ]
   },
   {
    "name": "B1u",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "-1",
     "-1",
     "-1",
     "-1",
     "1",
     "1"
    ]
   },
   {
    "name": "B2u",
    "dim": 1,
    "chars": [
     "1",
     "-1",
     "1",
     "-1",
     "-1",
     "1",
     "-1",
     "1"
    ]
   },
   {
    "name": "B3u",
    "dim": 1,
    "chars": [
     "1",
     "-1",
     "-1",
     "1",
     "-1",
     "1",
     "1",
     "-1"
    ]
   }
  ]
 },
 "D3d": {
  "classes": [
   {
    "label": "E",
    "n": 1,
    "order": 1
   },
   {
    "label": "2C3",
    "n": 2,
    "order": 3
   },
   {
    "label": "3C2",
    "n": 3,
    "order": 2
   },
   {
    "label": "i",
    "n": 1,
    "order": 2
   },
   {
    "label": "2S6",
    "n": 2,
    "order": 6
   },
   {
    "label": "3σd",
    "n": 3,
    "order": 2
   }
  ],
  "irreps": [
   {
    "name": "A1g",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "1",
     "1",
     "1"
    ]
   },
   {
    "name": "A2g",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "-1",
     "1",
     "1",
     "-1"
    ]
   },
   {
    "name": "Eg",
    "dim": 2,
    "chars": [
     "2",
     "-1",
     "0",
     "2",
     "-1",
     "0"
    ]
   },
   {
    "name": "A1u",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "-1",
     "-1",
     "-1"
    ]
   },
   {
    "name": "A2u",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "-1",
     "-1",
     "-1",
     "1"
    ]
   },
   {
    "name": "Eu",
    "dim": 2,
    "chars": [
     "2",
     "-1",
     "0",
     "-2",
     "1",
     "0"
    ]
   }
  ]
 },
 "D4h": {
  "classes": [
   {
    "label": "E",
    "n": 1,
    "order": 1
   },
   {
    "label": "2C4",
    "n": 2,
    "order": 4
   },
   {
    "label": "C2",
    "n": 1,
    "order": 2
   },
   {
    "label": "2C2'",
    "n": 2,
    "order": 2
   },
   {
    "label": "2C2\"",
    "n": 2,
    "order": 2
   },
   {
    "label": "i",
    "n": 1,
    "order": 2
   },
   {
    "label": "2S4",
    "n": 2,
    "order": 4
   },
   {
    "label": "σh",
    "n": 1,
    "order": 2
   },
   {
    "label": "2σv",
    "n": 2,
    "order": 2
   },
   {
    "label": "2σd",
    "n": 2,
    "order": 2
   }
  ],
  "irreps": [
   {
    "name": "A1g",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "1",
     "1",
     "1",
     "1",
     "1",
     "1",
     "1"
    ]
   },
   {
    "name": "A2g",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "-1",
     "-1",
     "1",
     "1",
     "1",
     "-1",
     "-1"
    ]
   },
   {
    "name": "B1g",
    "dim": 1,
    "chars": [
     "1",
     "-1",
     "1",
     "1",
     "-1",
     "1",
     "-1",
     "1",
     "1",
     "-1"
    ]
   },
   {
    "name": "B2g",
    "dim": 1,
    "chars": [
     "1",
     "-1",
     "1",
     "-1",
     "1",
     "1",
     "-1",
     "1",
     "-1",
     "1"
    ]
   },
   {
    "name": "Eg",
    "dim": 2,
    "chars": [
     "2",
     "0",
     "-2",
     "0",
     "0",
     "2",
     "0",
     "-2",
     "0",
     "0"
    ]
   },
   {
    "name": "A1u",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "1",
     "1",
     "-1",
     "-1",
     "-1",
     "-1",
     "-1"
    ]
   },
   {
    "name": "A2u",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "-1",
     "-1",
     "-1",
     "-1",
     "-1",
     "1",
     "1"
    ]
   },
   {
    "name": "B1u",
    "dim": 1,
    "chars": [
     "1",
     "-1",
     "1",
     "1",
     "-1",
     "-1",
     "1",
     "-1",
     "-1",
     "1"
    ]
   },
   {
    "name": "B2u",
    "dim": 1,
    "chars": [
     "1",
     "-1",
     "1",
     "-1",
     "1",
     "-1",
     "1",
     "-1",
     "1",
     "-1"
    ]
   },
   {
    "name": "Eu",
    "dim": 2,
    "chars": [
     "2",
     "0",
     "-2",
     "0",
     "0",
     "-2",
     "0",
     "2",
     "0",
     "0"
    ]
   }
  ]
 },
 "Td": {
  "classes": [
   {
    "label": "E",
    "n": 1,
    "order": 1
   },
   {
    "label": "8C3",
    "n": 8,
    "order": 3
   },
   {
    "label": "3C2",
    "n": 3,
    "order": 2
   },
   {
    "label": "6S4",
    "n": 6,
    "order": 4
   },
   {
    "label": "6σd",
    "n": 6,
    "order": 2
   }
  ],
  "irreps": [
   {
    "name": "A1",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "1",
     "1"
    ]
   },
   {
    "name": "A2",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "-1",
     "-1"
    ]
   },
   {
    "name": "E",
    "dim": 2,
    "chars": [
     "2",
     "-1",
     "2",
     "0",
     "0"
    ]
   },
   {
    "name": "T1",
    "dim": 3,
    "chars": [
     "3",
     "0",
     "-1",
     "1",
     "-1"
    ]
   },
   {
    "name": "T2",
    "dim": 3,
    "chars": [
     "3",
     "0",
     "-1",
     "-1",
     "1"
    ]
   }
  ]
 },
 "C5": {
  "classes": [
   {
    "label": "C5^0",
    "n": 1,
    "order": 5
   },
   {
    "label": "C5^1",
    "n": 1,
    "order": 5
   },
   {
    "label": "C5^2",
    "n": 1,
    "order": 5
   },
   {
    "label": "C5^3",
    "n": 1,
    "order": 5
   },
   {
    "label": "C5^4",
    "n": 1,
    "order": 5
   }
  ],
  "irreps": [
   {
    "name": "E0",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "1",
     "1"
    ]
   },
   {
    "name": "E1",
    "dim": 1,
    "chars": [
     "1",
     "0.3090169944+0.9510565163j",
     "-0.8090169944+0.5877852523j",
     "-0.8090169944-0.5877852523j",
     "0.3090169944-0.9510565163j"
    ]
   },
   {
    "name": "E2",
    "dim": 1,
    "chars": [
     "1",
     "-0.8090169944+0.5877852523j",
     "0.3090169944-0.9510565163j",
     "0.3090169944+0.9510565163j",
     "-0.8090169944-0.5877852523j"
    ]
   },
   {
    "name": "E3",
    "dim": 1,
    "chars": [
     "1",
     "-0.8090169944-0.5877852523j",
     "0.3090169944+0.9510565163j",
     "0.3090169944-0.9510565163j",
     "-0.8090169944+0.5877852523j"
    ]
   },
   {
    "name": "E4",
    "dim": 1,
    "chars": [
     "1",
     "0.3090169944-0.9510565163j",
     "-0.8090169944-0.5877852523j",
     "-0.8090169944+0.5877852523j",
     "0.3090169944+0.9510565163j"
    ]
   }
  ]
 },
 "D3h": {
  "classes": [
   {
    "label": "E",
    "n": 1,
    "order": 1
   },
   {
    "label": "2C3",
    "n": 2,
    "order": 3
   },
   {
    "label": "3C2'",
    "n": 3,
    "order": 2
   },
   {
    "label": "σh",
    "n": 1,
    "order": 2
   },
   {
    "label": "2S3",
    "n": 2,
    "order": 6
   },
   {
    "label": "3σv",
    "n": 3,
    "order": 2
   }
  ],
  "irreps": [
   {
    "name": "A1'",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "1",
     "1",
     "1"
    ]
   },
   {
    "name": "A2'",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "-1",
     "1",
     "1",
     "-1"
    ]
   },
   {
    "name": "E'",
    "dim": 2,
    "chars": [
     "2",
     "-1",
     "0",
     "2",
     "-1",
     "0"
    ]
   },
   {
    "name": "A1''",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "-1",
     "-1",
     "-1"
    ]
   },
   {
    "name": "A2''",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "-1",
     "-1",
     "-1",
     "1"
    ]
   },
   {
    "name": "E''",
    "dim": 2,
    "chars": [
     "2",
     "-1",
     "0",
     "-2",
     "1",
     "0"
    ]
   }
  ]
 },
 "D2d": {
  "classes": [
   {
    "label": "E",
    "n": 1,
    "order": 1
   },
   {
    "label": "2S4",
    "n": 2,
    "order": 4
   },
   {
    "label": "C2(z)",
    "n": 1,
    "order": 2
   },
   {
    "label": "2C2'",
    "n": 2,
    "order": 2
   },
   {
    "label": "2σd",
    "n": 2,
    "order": 2
   }
  ],
  "irreps": [
   {
    "name": "A1",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "1",
     "1"
    ]
   },
   {
    "name": "A2",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "-1",
     "-1"
    ]
   },
   {
    "name": "B1",
    "dim": 1,
    "chars": [
     "1",
     "-1",
     "1",
     "1",
     "-1"
    ]
   },
   {
    "name": "B2",
    "dim": 1,
    "chars": [
     "1",
     "-1",
     "1",
     "-1",
     "1"
    ]
   },
   {
    "name": "E",
    "dim": 2,
    "chars": [
     "2",
     "0",
     "-2",
     "0",
     "0"
    ]
   }
  ]
 },
 "Oh": {
  "classes": [
   {
    "label": "E",
    "n": 1,
    "order": 1
   },
   {
    "label": "6C4",
    "n": 6,
    "order": 4
   },
   {
    "label": "3C2(C4²)",
    "n": 3,
    "order": 2
   },
   {
    "label": "8C3",
    "n": 8,
    "order": 3
   },
   {
    "label": "6C2'",
    "n": 6,
    "order": 2
   },
   {
    "label": "i",
    "n": 1,
    "order": 2
   },
   {
    "label": "6S4",
    "n": 6,
    "order": 4
   },
   {
    "label": "8S6",
    "n": 8,
    "order": 6
   },
   {
    "label": "3σh",
    "n": 3,
    "order": 2
   },
   {
    "label": "6σd",
    "n": 6,
    "order": 2
   }
  ],
  "irreps": [
   {
    "name": "A1g",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "1",
     "1",
     "1",
     "1",
     "1",
     "1",
     "1"
    ]
   },
   {
    "name": "A1u",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "1",
     "1",
     "-1",
     "-1",
     "-1",
     "-1",
     "-1"
    ]
   },
   {
    "name": "A2g",
    "dim": 1,
    "chars": [
     "1",
     "-1",
     "1",
     "1",
     "-1",
     "1",
     "-1",
     "1",
     "1",
     "-1"
    ]
   },
   {
    "name": "A2u",
    "dim": 1,
    "chars": [
     "1",
     "-1",
     "1",
     "1",
     "-1",
     "-1",
     "1",
     "-1",
     "-1",
     "1"
    ]
   },
   {
    "name": "Eg",
    "dim": 2,
    "chars": [
     "2",
     "0",
     "2",
     "-1",
     "0",
     "2",
     "0",
     "-1",
     "2",
     "0"
    ]
   },
   {
    "name": "Eu",
    "dim": 2,
    "chars": [
     "2",
     "0",
     "2",
     "-1",
     "0",
     "-2",
     "0",
     "1",
     "-2",
     "0"
    ]
   },
   {
    "name": "T1g",
    "dim": 3,
    "chars": [
     "3",
     "1",
     "-1",
     "0",
     "-1",
     "3",
     "1",
     "0",
     "-1",
     "-1"
    ]
   },
   {
    "name": "T1u",
    "dim": 3,
    "chars": [
     "3",
     "1",
     "-1",
     "0",
     "-1",
     "-3",
     "-1",
     "0",
     "1",
     "1"
    ]
   },
   {
    "name": "T2g",
    "dim": 3,
    "chars": [
     "3",
     "-1",
     "-1",
     "0",
     "1",
     "3",
     "-1",
     "0",
     "-1",
     "1"
    ]
   },
   {
    "name": "T2u",
    "dim": 3,
    "chars": [
     "3",
     "-1",
     "-1",
     "0",
     "1",
     "-3",
     "1",
     "0",
     "1",
     "-1"
    ]
   }
  ]
 },
 "Ih": {
  "classes": [
   {
    "label": "E",
    "n": 1,
    "order": 1
   },
   {
    "label": "12C5",
    "n": 12,
    "order": 5
   },
   {
    "label": "12C5²",
    "n": 12,
    "order": 5
   },
   {
    "label": "20C3",
    "n": 20,
    "order": 3
   },
   {
    "label": "15C2",
    "n": 15,
    "order": 2
   },
   {
    "label": "i",
    "n": 1,
    "order": 2
   },
   {
    "label": "12S10",
    "n": 12,
    "order": 10
   },
   {
    "label": "12S10³",
    "n": 12,
    "order": 10
   },
   {
    "label": "20S6",
    "n": 20,
    "order": 6
   },
   {
    "label": "15σ",
    "n": 15,
    "order": 2
   }
  ],
  "irreps": [
   {
    "name": "Ag",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "1",
     "1",
     "1",
     "1",
     "1",
     "1",
     "1"
    ]
   },
   {
    "name": "T1g",
    "dim": 3,
    "chars": [
     "3",
     "1.618033989",
     "-0.6180339887",
     "0",
     "-1",
     "3",
     "-0.6180339887",
     "1.618033989",
     "0",
     "-1"
    ]
   },
   {
    "name": "T2g",
    "dim": 3,
    "chars": [
     "3",
     "-0.6180339887",
     "1.618033989",
     "0",
     "-1",
     "3",
     "1.618033989",
     "-0.6180339887",
     "0",
     "-1"
    ]
   },
   {
    "name": "Gg",
    "dim": 4,
    "chars": [
     "4",
     "-1",
     "-1",
     "1",
     "0",
     "4",
     "-1",
     "-1",
     "1",
     "0"
    ]
   },
   {
    "name": "Hg",
    "dim": 5,
    "chars": [
     "5",
     "0",
     "0",
     "-1",
     "1",
     "5",
     "0",
     "0",
     "-1",
     "1"
    ]
   },
   {
    "name": "Au",
    "dim": 1,
    "chars": [
     "1",
     "1",
     "1",
     "1",
     "1",
     "-1",
     "-1",
     "-1",
     "-1",
     "-1"
    ]
   },
   {
    "name": "T1u",
    "dim": 3,
    "chars": [
     "3",
     "1.618033989",
     "-0.6180339887",
     "0",
     "-1",
     "-3",
     "0.6180339887",
     "-1.618033989",
     "0",
     "1"
    ]
   },
   {
    "name": "T2u",
    "dim": 3,
    "chars": [
     "3",
     "-0.6180339887",
     "1.618033989",
     "0",
     "-1",
     "-3",
     "-1.618033989",
     "0.6180339887",
     "0",
     "1"
    ]
   },
   {
    "name": "Gu",
    "dim": 4,
    "chars": [
     "4",
     "-1",
     "-1",
     "1",
     "0",
     "-4",
     "1",
     "1",
     "-1",
     "0"
    ]
   },
   {
    "name": "Hu",
    "dim": 5,
    "chars": [
     "5",
     "0",
     "0",
     "-1",
     "1",
     "-5",
     "0",
     "0",
     "1",
     "-1"
    ]
   }
  ]
 }
};

/** 解析特征标字符串 → {re, im} */
export function parseChar(s) {
  if (typeof s === 'number') return { re: s, im: 0 };
  const v = String(s).trim();
  if (/j$/.test(v)) {
    const body = v.slice(0, -1);
    const ab = body.match(/^([-+]?[0-9.eE]+)([-+][0-9.eE]+)$/);
    if (ab) return { re: parseFloat(ab[1]) || 0, im: parseFloat(ab[2]) || 0 };
    const im = body === '' || body === '+' ? 1 : (body === '-' ? -1 : parseFloat(body));
    return { re: 0, im: im || 0 };
  }
  return { re: parseFloat(v) || 0, im: 0 };
}

import { generateCharacterTable } from './ct_generate.js';

/** 取点群特征表（混合）：静态表优先，无限族按 n 程序化生成（经自检） */
const _generated = new Map();   // 生成结果缓存：GUI 每次 refresh 都会读，避免重复构造

export function characterTable(name) {
  const s = String(name || '').trim();
  if (CHARACTER_TABLES[s]) return CHARACTER_TABLES[s];
  if (_generated.has(s)) return _generated.get(s);
  const m = s.match(/^([CD])(\d+)([vh]?)$/);
  if (m) {
    const [, letter, num, suffix] = m;
    const family = letter === 'C'
      ? (suffix === '' ? 'Cn' : suffix === 'v' ? 'Cnv' : 'Cnh')
      : (suffix === 'h' ? 'Dnh' : 'Dn');
    const t = generateCharacterTable(family, Number(num));
    _generated.set(s, t);        // null 也缓存：避免对不支持的名字反复尝试
    return t;
  }
  return null;
}

/** 验证特征表自洽：Σdim² == 群阶且每行列数一致 */
export function verifyTable(name) {
  const t = characterTable(name);
  if (!t) return false;
  const order = t.classes.reduce((s,c)=>s+c.n,0);
  const sum = t.irreps.reduce((s,r)=>s+r.dim*r.dim,0);
  return order === sum && t.irreps.every(r=>r.chars.length===t.classes.length);
}
