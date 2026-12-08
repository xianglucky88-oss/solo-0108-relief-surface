# 浮雕铣削行程预审（milling）

把“各层各自够得到的格子”变成**一份在同一工单、同一预算内真正能送机的铣削行程**，并由独立收件端按实际机走记录复核。零依赖、Node.js ≥ 22（纯 ESM）。

## 一键复算

```sh
# 生成示例工单（可选，仓库已带 workorder.demo.json）
node milling/make-demo.mjs
# 求解 + 收件端复核 + 生成全部报告产物（约 4 秒，精确搜索可穷尽）
node milling/src/cli.js all --wo milling/workorder.demo.json --out milling/out
# 规则/最优性测试（17 项，含与暴力枚举的对拍）
node milling/check.js
# 或在仓库根目录：npm run mill:demo / npm run mill:check
```

对任意工单：

```sh
node milling/src/cli.js all     --wo /path/to/workorder.json --out /path/to/out
node milling/src/cli.js verify  --wo /path/to/workorder.json --log /path/to/machine-log.json
node milling/src/cli.js evaluate --wo /path/to/workorder.json --log actual.json --plan out/plan.json
```

`verify` 对拒收记录以退出码 2 结束，并在 JSON 的 `firstViolation` 给出**最先违规的趟号与刀位**；记录末尾未撤刀时错误码为 `END_NOT_RETRACTED`，`position` 即最后刀位。

## 工单格式（`relief-milling-workorder/1`）

```jsonc
{
  "id": "任意工单号",
  "grid": { "width": 9, "height": 7, "stepX": 2.0, "stepY": 1.0 }, // 横/纵毫米格距
  "stock": { "cells": [[...]] },   // 料坯逐格料高 mm；也可给统一数值；0 = 无料孔
  "target": { "cells": [[...]] },  // 目标实面逐格料高；null = 孔（透明，无目标料）
  "layers": [ { "id": "Z7", "z": 7 }, ... ], // 切层清单：刀底绝对料高 z，必须从高到低
  "entries": [ [3,1], ... ],       // 逐层入口，与 layers 一一对应 [x,y]
  "clamps": [ [0,0], ... ],        // 夹具占格（刀头足迹永远不得覆盖）
  "tool": { "shape": "plus", "radius": 1 }, // 刀头占格；也可用 {"cells":[[dx,dy],...]}
  "budget": { "steps": 18 }        // 总进给步数（所有共边移动，含回程）
}
```

加载器兼容多种别名（`dx/dy/pitchX`、`blank`、`targetSurface`、`fixtures`、`feedSteps` 等），见 `src/schema.js`。坐标约定：`x` 为横列、`y` 为纵行，`Z` 为料高；格面积 `A = stepX·stepY`。

## 规则实现（与任务逐条对应）

- **刀心走共边格**：一趟路径是刀心格序列，相邻点曼哈顿距离必须为 1；每步（含回程）计 1 个进给步。
- **放刀与每步足迹三合法**（`placement()`）：刀头偏移全部落在界内；足迹不含任何夹具格；足迹不得覆盖 `target > 本层 z` 的目标料（否则即“伤比本层更高的目标料”）。入口落刀同样校验。
- **孔**：`stock=0` 的无料孔可被足迹覆盖、可作通道，但该格去料为 0；`target=null` 的目标孔在法线/贴图中留透明。
- **趟结构**：每趟从该层 `entry` 落刀（落刀足迹即时生效，落刀后立即撤刀也算切过），路径必须回到同一入口并带 `retracted:true`。趟次切层下标只能不减（z 不回升）；同层可多趟——优化时把同层多趟拼接为一趟闭合 walk，步数与足迹并集不变。
- **预算**：所有趟的路径边数之和 ≤ `budget.steps`；求解器在“向入口回程仍够预算”的前提下剪枝。
- **去料体积**：残料高 `h[c]` 取所有覆盖该格的切层 z 与料坯高的最小值；`V = A·Σ(blank[c] − h[c])`。同格同层重复扫过不重复计去料。
- **目标**：体积最大；同体积取总步数最少。

## 优化器（`src/solve.js`）

- `exactSolve`：按切层从高到低、每层“跳过或一趟闭合 walk”做 DFS；状态 `(层, 刀心, 全格料高码)` 做支配记忆（同状态更少已用步严格占优），并用**后缀可达底**构造安全上界剪枝；记忆表有上限防止 OOM。搜索穷尽时返回 `optimal:true` 与节点数（示例工单 1 797 202 节点 / ~4 s 穷尽，最优 192 mm³ / 18 步 / 3 趟）。
- `heuristicSolve`：行/列扫线、区间组合、入口分量 DFS 闭合巡游、奖励贪心等结构候选（按图层缓存）+ 束搜索 + 单趟替换/插入/删除局部改进；用于大工单兜底。`solvePlan` 默认先精确、触顶再与启发式择优。
- `check.js` 在 4 个微型工单上用**独立的无剪枝暴力枚举**对拍精确解的体积与步数，并校验 17 项语义。

## 不计步数的最低可达料面与区域分类（`src/geom.js`）

- 每层建合法刀心图 `G_l`，求入口连通分量；分量内任意刀心足迹可被不限步的闭合遍历全覆盖。
- `reachH[c] = min(blank[c], 所有能覆盖 c 的可达层 z)`，即“不计步数时的最低可达料面”。
- 逐格主标签（优先级）：`受夹 clamped` → `放不下 nofit`（不存在任何界内且不压夹的贴合格）→ `送不到 unreachable`（可贴合但无任何层入口分量能覆盖）→ `孔 hole` → `可达但未列入计划 reachable-unplanned`（计划残料高于 `reachH`）→ `已列入计划 planned`。CSV/JSON/HTML 均带每格判定说明。

## 法线（`src/geom.surfaceNormals`）

对**本计划实切残料场 P**，用原相邻格取差并除以横/纵毫米格距：内部中心差分 `gx=(P[x+1]−P[x−1])/(2·stepX)`、`gy=(P[y+1]−P[y−1])/(2·stepY)`，边界用单侧相邻格；`n=normalize(−gx,−gy,1)`，输出 `[nx,ny,nz]`；孔格与残料为 0 的格输出 `null`（SVG 白底斜线、JSON null、RGB 法线贴图按 `(n·0.5+0.5)·255` 编码）。`out/normals.json` 同时写明约定。

## 产物（`out/`）

| 文件 | 内容 |
|---|---|
| `plan.json` | 提交的最优行程单（趟、层、入口、步数、刀心序列、足迹格、残料场、求解认证） |
| `machine-log.json` | 同一计划导出的**机走记录**（收件端输入格式） |
| `verify.json` | 收件端对该记录的完整复核回执（必须 accepted） |
| `residual.csv` | 逐格料坯/目标/可达底/计划残料/区域标签/说明 |
| `regions.json`、`reach.json` | 区域分类与可达包络、贴合标记 |
| `normals.json`、`normal-map.svg` | 实切面法线数值与法线图（孔透明） |
| `report.html` | 自包含报告：四张地图、两组**三剖面并排**（目标/可达底/本计划）+ 区域色条、法线图、行程单、拒收案例表、合法异件差额 |
| `report.md` | 同内容的 Markdown 摘要 |
| `alt/machine-log-alt.json`、`alt/evaluation.json` | 一条合法但不同的实际机走记录及其真实残料、去料差额（示例：160 vs 192 mm³，差 −32） |
| `rejects/*.json` | 7 个违规记录的复核回执（压夹/出界/入口不符/回升/不共边/超预算/末尾未撤刀） |
| `summary.json` | 关键指标与全部裁决汇总 |

## 与“起棱工坊”的关系

本目录是同一浮雕课题的**送机侧**：`domain/` 负责透明轮廓→高度场→法线/预览（设计面），`milling/` 消费“目标实面 + 工单工艺约束”，产出可复核的铣削行程与实切面法线/剖面报告。两者互不依赖；根目录 `npm run check`（原有 10 个烘焙流程检查）与 `npm run build` 不受影响。
