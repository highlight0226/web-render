# GROMACS 测试文件

把 `.gro` 与同名/对应拓扑一起载入（多选后拖入，或「＋ 添加文件 → 载入」）：

| 坐标 | 拓扑 | 预期 |
|---|---|---|
| `gromacs_water.gro` | `gromacs_water.itp` | 3 原子、2 根 O–H 键 |
| `gromacs_water2.gro` | `gromacs_water2.top` | 6 原子、4 根键（SOL×2 展开） |
| `gromacs_methane.gro` | `gromacs_methane.top` | 5 原子、4 根 C–H 键 |
| `gromacs_triclinic.gro` | 可配 `gromacs_water.itp` | 3 原子、三斜盒；盒参数约 a=20 Å,b=25 Å,c=30 Å |

`.top/.itp` 单独载入时只会尝试匹配当前分子的原子数；请先载入 `.gro`，或把两者一起选中载入。
