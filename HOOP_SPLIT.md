# 圆周浮雕 → 两片套箍：切边优化与验收（实现说明）

本目录在「起棱工坊」浮雕烘焙台（透明度阈值 → 有符号距离 → 坡形剖面高度 → 法线 → 斜光）
之上，实现任务书要求的**圆周浮雕两片套箍切分**全流程：

- 以底圆半径 `R0` 上的真实弧长 `dx = 2πR0/N` 与轴向格距 `dy` 烘焙物理网格；
- 按工单在两个互不交叠的刻度区内逐行选格边，精确求解压边覆盖浮雕量最小的全套切边；
- 对两片逐行校验真实弧宽（含过零片环绕计宽）、逐行禁位、邻行最大错格、压边限高；
- 成本按每条压带的**实际覆盖弧长 × 行距**求和，多条压带重复覆盖同一处时重复计；
- 输出两片独立切边图、刻度装回审计、接头两侧 probe 读数/法线与斜光证据；
- 提供无头 CLI、`npm run check -- hoop` 回归校验和浏览器面板。

默认工单实例 `GD-HOOP-2026-1207-01` 已完整求解并通过全部 10 项验收，
**最优压边覆盖量 = 1245.351936 mm²**，裁决 `accepted=true`，产物在 `out/`。

## 一、任务条款 → 实现对照

| 任务书条款 | 实现位置 | 产物/证据 |
| --- | --- | --- |
| 圆周浮雕交为两片套箍，末列与首列相邻 | `domain/hoop-grid.js` 的周期 N 环绕；`domain/circumference.js` 生成周期无缝长条 | `out/surface-source.png`、`out/grid-layout.png` |
| 保留阈值、坡形、安装角 | 工单 `bake={threshold:128,width:10,depth:7,shape:'soft'}` 直接喂给既有 `bake()`；`scale.installAngleDeg=30` 经 `textureToScaleU/scaleToTextureU` 全流程唯一映射 | `out/surface-height.png`、`surface-normal.png`、`surface-lit.png`；`hoop-verdict.json` 的 `scale-frame` |
| 以底圆弧长与轴向格距烘焙 | `dx=2πR0/N=7.853981634 mm/格`（R0=60，N=48），`dy=8 mm/行`（M=24）；源图按每格 8×8 像素采样为 384×192 | `out/workorder.json` 的 `scale`；`plan.json` 的 `grid` |
| 共同刻度起线、方向 | `scale.originEdge=0`、`direction=1`（支持 −1 反向映射，回归含往返断言） | 裁决 `scale-frame` |
| 两接头各自不交叠刻度区 | `joints[0].zone=[6,10]`（J1）、`joints[1].zone=[12,17]`（J2）；`validateWorkOrder` 拒绝区间交叠 | 裁决 `workorder`；`cut-plan.svg` 分区底色 |
| 逐行禁位 | `forbidden:[{row,edges[]}]`，候选集逐行剔除 | 裁决 `row-edges`；回归小例 |
| 两片弧宽上下限 | `pieceLimits`：P1（J1→J2 短弧）[46,80] mm；P2（J2→J1 过零长片）[296,332] mm | 裁决 `arc-width`，24 行×2 片全过 |
| 邻行最大错格 | `maxRowShift=2`，DP 转移约束 `|e_{r+1,j}-e_{r,j}|≤K` | 裁决 `stagger` |
| 每行在两区各选一条格边 | DP 状态为每行 `(a_r∈J1候选, b_r∈J2候选)` | `out/plan.json` 的 `rows[].edges` |
| 两片均验真实弧宽，包括过零片 | `forwardCells` 环绕计数；验收器再用逐格步行独立复算；P2 行经刻度 0（r0：15→8 环绕 41 格 = 322.013 mm） | 裁决 `arc-width` 的 `zeroCrossing`；报告表“过零片”列 |
| 夹具向接头两侧各压工单弧长 | `press.arcLength=20 mm`；每边生成 `[s_e−P,s_e]` 与 `[s_e,s_e+P]` 圆弧带（自动跨零切段） | `plan.json` 的 `stripLedger`（96 条压带台账）；overlay 黄色足迹 |
| 受压实料不得超工单限高 | 压带矩形内取实收 `heights` 最大值（高加在底半径上，另报 `R0+hmax`）；`press.heightLimit=4.5 mm`，超限候选剔除 | 裁决 `press-height`；候选矩阵中 CAP 项被剪枝 |
| 取全套压边覆盖浮雕量最小者 | 分层动态规划（状态=行内两边对，同行弧宽耦合、邻行错格耦合），全局精确最优；同成本按累计错格/边序确定性 tie-break | `plan.optimizer`；裁决 `optimality`（重解一致） |
| 按实际弧长乘行距计 | 对实收 mask 在行带内积分覆盖弧长 `L_cov`，每条压带成本 `L_cov·dy`（mm²）；部分覆盖按光栅列弧长交叠精确折算 | `stripLedger[].coveredArcMm/costMm2` |
| 同一处重复受压重复计 | 4 条压带/行独立求和，不做并集；`findRepeatEvents` 列出交叠事件；小例构造 1 mm 交叠断言双计 | 裁决 `cost`；`tools/workflow.js` 的 `hoop` 小例 |
| 高加在底半径上，接头不改变纹样方位 | 弧宽只用底圆 dx；高度场径向叠加 R0+h；切分/装回共用同一刻度映射，不对单片旋转 | 渲染器归属映射 0  mismatch（`tools/check-owner.js`） |
| 两片可独立开验切边，按刻度装回 | 每片独立 RGBA 切边图 + `hoop-A.cells.json`/`hoop-B.cells.json` 逐行格列清单；装回审计逐行断言两片列集不交且并集=N | `out/hoop-A-*.png`、`hoop-B-*.png`；裁决 `reassembly` |
| 缺格、重格或错位拒收 | 验收器对每行做列集合 partition 审计 + 边必须在本区/非禁/整数 | `verifyPlan` 返回 `accepted=false` 并列 errors；CLI 退出码 1 |
| 照明、轮廓、接头两侧读数及法线取实收曲面 | 全部读自 `bake()` 结果：`probe` 距离/高度/法线、`preview` 斜光、工坊光照模型；报告含 173 个读数样本与最强坡向光照反差 Δ=0.5503 | `out/joint-readings.json`、`hoop-report.md` 第三节、`surface-lit.png`、`cut-plan-overlay.png` |

## 二、文件结构

```
domain/hoop-grid.js       刻度网格/底圆弧长/环绕区间/安装角与方向映射（纯几何）
domain/circumference.js   周期圆周浮雕长条构图（确定性，复用工坊栅格约定）
domain/hoop.js            工单模型与校验、实收曲面采样、DP 求解、枚举对照、
                          独立验收、probe/照明证据、PNG/SVG/网格图渲染、Markdown 报告
ui/hoop-panel.js          浏览器面板（同一核心在页面内求解/验收/下载）
tools/png.js              无依赖 PNG 编码/解码（8 位灰度/RGB/RGBA）
tools/hoop.js             命令行执行器，产出 out/ 全套交付物
tools/workflow.js         既有 10 项流程检查 + 新增 hoop 检查（含枚举对照/双计小例）
tools/explore.js          候选可行性矩阵调参脚本（开发用）
tools/check-owner.js      片归属像素级核对脚本（开发用）
out/                      运行 `npm run hoop` 生成的全部产物（见下）
```

## 三、运行方式

```sh
npm run check -- hoop     # 只跑套箍检查（DP==全枚举、过零、双计、映射往返、默认实例全验收）
npm run check             # 11 项检查全跑（含原有 10 项）
npm run hoop              # 用内置工单+内置圆周浮雕生成 out/ 全套产物，验收通过退出码 0
npm run build && npm start # 浏览器打开 http://127.0.0.1:8080，页面底部“套箍切分”面板
```

CLI 支持替换工单与实收表面：

```sh
node tools/hoop.js --workorder my-workorder.json --surface my-strip.png --out out-custom
#   --surface builtin（默认，内置构图）| <png 路径> | demo（工坊内置 200×200 圆形示例）
#   --strict  验收不通过时以退出码 1 结束（默认亦然：拒收即 exit 1）
```

`--surface` 的 PNG 为 8 位、边长 ≤384 的透明轮廓图（灰度/RGB/RGBA 均可解码）；
采样器按 `图像宽 ↔ N 列、图像高 ↔ M 行` 映射，物理弧长/行距仍以工单 `scale` 为准。
已验证：把 `out/surface-source.png` 作为 `--surface` 回灌，得到完全相同的最优值
`1245.351936 mm²`（PNG 编解码与映射闭环）。

## 四、工单 Schema（`out/workorder.json`）

```jsonc
{
  "format": "gongdan/hoop-split/1",
  "id": "GD-HOOP-2026-1207-01",
  "scale": {
    "columns": 48,            // 周向格数 N（末列与首列周期相邻）
    "rows": 24,               // 轴向行数 M
    "baseRadius": 60,         // 底半径 R0 mm；高度 h 径向加在其上
    "arcPitch": 7.853981634,  // 底圆弧长 dx=2πR0/N；缺省自动计算且校验一致
    "axialPitch": 8,          // 轴向格距 dy mm（成本乘子）
    "originEdge": 0,          // 共同刻度起线（第 0 条格边）
    "direction": 1,           // 1=索引沿光栅列增大；-1=反向
    "installAngleDeg": 30     // 安装角（纹样相对起线偏移，全流程保留）
  },
  "bake": {"threshold": 128, "width": 10, "depth": 7, "shape": "soft",
           "samplesPerCellX": 8, "samplesPerCellY": 8}, // 交既有 bake()
  "joints": [
    {"id": "J1", "zone": {"start": 6, "end": 10}},     // 格边闭区间，两区不得交叠
    {"id": "J2", "zone": {"start": 12, "end": 17}}
  ],
  "forbidden": [{"row": 10, "edges": [8]}],            // 逐行禁位（可多行、多边）
  "pieceLimits": [
    {"id": "P1", "fromJoint": "J1", "toJoint": "J2", "minArc": 46, "maxArc": 80},
    {"id": "P2", "fromJoint": "J2", "toJoint": "J1", "minArc": 296, "maxArc": 332}
  ],
  "maxRowShift": 2,                 // 邻行同一接头最大错格（格）
  "press": {"arcLength": 20, "heightLimit": 4.5},    // 每侧压边弧长 P；受压实料限高
  "lighting": {"azimuth": 135, "elevation": 35},
  "artwork": { /* 内置构图参数；使用 --surface 外部图时可留空 */ }
}
```

## 五、优化与验收算法

1. **实收曲面**：内置长条经 `buildCircumStrip` 构图（三条波状周脊、两排 12 重复凸苞、
   上下细脊、两个接头注册槽、四个孔洞；周向周期无缝），再经 `bake()` 得到
   `mask / distance / heights / normals / heightMap / normalMap`。
2. **采样账**：预计算每个网格行带 × 每个光栅列的覆盖比例 `cov` 与最大高度 `maxH`；
   每条压带弧区间与光栅列圆区间做精确弧长交叠，得 `coveredArc = Σ overlap·cov`、
   `cost = coveredArc·dy`、`hmax` 及最高点像素。
3. **候选**：每行每接头候选 = 刻度区整数边 ∩ 非禁位 ∩ 两侧压带 `hmax≤Hlim`。
4. **精确 DP**：状态 `(a_r,b_r)`；同行用两片环绕弧宽上下限过滤；
   转移要求两个接头邻行错格均 ≤K；代价为四压带成本之和。
   复杂度 `O(M·|A|·|B|·(2K+1)²)`，默认实例访问 182 个状态、1135 次转移，毫秒级。
   同成本确定性 tie-break（累计错格 → 边索引）。
5. **独立验收** `verifyPlan` 重算全部约束、重解 DP 比对最优值、逐格步行复算弧宽、
   逐行列集合审计装回、重算压带限高与台账、读取 96 个相邻 probe + 77 个压带峰值
   probe 与照明证据；任一不过则 `accepted=false` 并给出拒收原因，CLI 退出码 1。
6. **最优性旁证**：`tools/workflow.js hoop` 在 12×2 小例上用全序列枚举
   （`bruteForceSolve`）与 DP 比对最优值完全相等，并构造窄片压带交叠
   （交叠 1 mm）断言同一弧段被两条压带重复计账。

## 六、默认实例结果摘要（`out/hoop-report.md`）

- 选定切边绝大多数行落在注册槽中心 `J1=8、J2=15`（P1=7 格 54.98 mm，
  P2=41 格 322.01 mm 过零）；禁位/成本/错格驱动 9 行阶梯移动，例如
  r2 `(8,14)`、r5 `(8,16)`、r6 `(9,15)`、r10 因 J1=8 被禁改 `(7,15)`、
  r13 `(9,16)`、r21 因 J2=15 被禁改 `(8,14)`、r22 `(7,15)`。
- 24 行两片弧宽全部落在工单上下限内；邻行错格 ≤2；全部 96 条压带
  `hmax≤2.977 mm < 4.5 mm`（限高约束在候选剪枝中实际生效，大量高原候选因
  hmax 5–7 mm 被剔除）。
- 最优总成本 **1245.351936 mm²**（DP 最优值一致，台账重算一致）；
  本方案四压带弧区间无交叠（`repeatEvents=0`），但计账始终按四条独立求和，
  重复计规则由小例枚举测试覆盖。
- 实收曲面证据：96 个切边相邻 probe 法线全部单位长度；77 个压带峰值 probe
  高度 0–2.977 mm，左右坡法线反向（如 `[0.6118,0,0.791]` 与 `[-0.6118,0,0.791]`）；
  最强坡点两方位光照 0.9165 vs 0.3662（Δ=0.5503）。
- 装回审计：每行 P1/P2 格列不交且并集 = 48 列，无缺格/重格/错位。

## 七、`out/` 产物

| 文件 | 内容 |
| --- | --- |
| `workorder.json` | 本次求解使用的完整工单（含派生 dx） |
| `plan.json` | 逐行选边、两片逐行格列/弧宽、96 条压带台账、重复事件、DP 元数据 |
| `hoop-verdict.json` | 机器裁决（10 项检查、errors、成本、曲面/照明证据） |
| `hoop-report.md` | 中文裁决报告（条款明细 + 逐行表 + 读数表） |
| `joint-readings.json` | 全部接头两侧相邻/峰值 probe 与照明对比 |
| `hoop-A.cells.json` / `hoop-B.cells.json` | 两片独立切边格列清单（按刻度开验/装回） |
| `cut-plan.svg` | 带刻度标签、分区、切边折线、压带足迹的矢量图 |
| `cut-plan-overlay.png` | 实收斜光底上的切边/压带叠加（切边像素位置已逐行核验） |
| `surface-source.png` / `surface-height.png` / `surface-normal.png` / `surface-lit.png` | 源轮廓与实收烘焙三贴图 |
| `hoop-A-{height,normal,lit}.png`、`hoop-B-{height,normal,lit}.png` | 两片独立切边贴图（非本片格列透明） |
| `grid-layout.png` | N×M 归属网格 + 高度明暗 + 刻度尺 |
| `reassembled-lit.png` | 两片按刻度归位后的斜光曲面（与原实收斜光一致） |
