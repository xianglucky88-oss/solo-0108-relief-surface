# 硬影反推工单契约（qiling-shadow-workorder/1）

由硬影照片反推浮雕格心高度，并交付按物理格距重算的法线与斜光稿。
实现位于 `domain/shadow/`（纯 ESM，无第三方依赖），命令行入口 `tools/shadow.js`，
自检 `tools/shadow-check.js`（已挂入 `npm run check -- shadow`）。

## 一条命令

```sh
node tools/shadow.js examples/hard-shadow/workorder.json
# 或
npm run example:shadow
```

产物写入工单旁的 `shadow-out/`（可用 `--out DIR` 改目录）。冲突时退出码 `2`，
只写 `conflict.json`，不产出任何贴图（停烘）。

## 坐标与挡光规则（必须与照片生成时一致）

- 网格 `rows` 行 × `cols` 列；行号 `r` 向下（图像 +Y），列号 `c` 向右（+X），
  高度 `z` 向上，单位 mm。
- `dxMm`：相邻列格心的横距；`dyMm`：相邻行格心的纵距（毫米格距）。
- 每盏照片灯给“来向”和“每步升高” `riseMm`：
  - 来向是**光源所在一侧**，内部归一为“从被照格心朝向光源”的索引步
    `step = {dr, dc}`，八向之一：

    | 来向词（节选） | step (dr,dc) |
    |---|---|
    | `top` / `north` / `N` / `上` | (-1, 0) |
    | `bottom` / `south` / `S` / `下` | (+1, 0) |
    | `left` / `west` / `W` / `左` | (0, -1) |
    | `right` / `east` / `E` / `右` | (0, +1) |
    | `top-left` / `nw` / `左上` / `diag-tl` | (-1, -1) |
    | `top-right` / `ne` / `右上` / `diag-tr` | (-1, +1) |
    | `bottom-left` / `sw` / `左下` / `diag-bl` | (+1, -1) |
    | `bottom-right` / `se` / `右下` / `diag-br` | (+1, +1) |

  也可直接给 `toward: [dr, dc]`。
  - 沿 `step` 第 `k` 跳的格心 q 相对被照点 p 的柱顶，光线高度为
    `h[p] + k * riseMm`（每跳一个索引步；对角跳的物理长度是 `hypot(dx,dy)`，
    但“每步升高”按索引跳计 mm）。
- **只有透明轮廓内的格是真实柱顶，才允许挡光**；轮廓外格高恒为 0 且不是挡光柱。
- q 挡光当且仅当 `h[q]` **严格高于**光线：`h[q] > h[p] + k*riseMm`。
  相等不算挡（严格不等号）。
- 照片格心判影：沿来向任一候选柱满足上述严格条件 => `shadow`；
  全部不满足 => `lit`；标注为 `unknown` 的格不提供观测约束，
  但它只要在轮廓内，**仍作为变量柱参与其它格的挡光**。
- 全部灯的全部标注在同一个高度面上联合约束。

所有约束比较在定点整数空间进行（按工单数值的最大小数位定标），
严格不等号不会被浮点边界翻转。

## 工单字段

```jsonc
{
  "format": "qiling-shadow-workorder/1",
  "id": "crest-7x7",
  "grid": { "rows": 7, "cols": 7, "dxMm": 3, "dyMm": 3 },
  "tiers": [0, 1, 2, 3, 4],          // 格心高度档（mm，非负，自动排序去重）
  "edgeMaxDiffMm": 2,                 // 共边（四邻接、两个轮廓内格）高差上限
  "measurements": { "3,3": 4, "2,3": 3 }, // 实测高：键 "行,列"，值 mm；也支持数组
  "alphaThreshold": 128,              // 轮廓 alpha >= 阈值纳入（刚好达阈纳入）
  "heightMaxMm": 4,                   // 高度 PNG 的 8 位编码满量程，默认取最大档/实测
  "cellPx": 28,                       // 斜光稿每格放大像素
  "outline": "outline.png",           // 透明轮廓图，相对工单目录；也可用 inside 内联
  "inside": [[1,0,1]],                // 可选：rows×cols 的 0/1 掩码（优先于轮廓图）
  "lights": [
    {
      "id": "L1-top",
      "from": "top",                  // 或 "toward":[dr,dc]
      "riseMm": 0.5,                  // 每步升高 mm（>=0）
      "labels": [["lit","shadow"]]    // 内联标注矩阵；或改用 "photo": "photos/L1.png"
    }
  ],
  "newLights": [
    { "id": "N1-bottom", "from": "bottom", "riseMm": 0.5 },
    { "id": "N3-free", "azimuth": 205, "elevation": 28 } // 任意方位仅渲染
  ]
}
```

字段别名均被接受：`rows/r/height`、`cols/c/width`、`dxMm/dx/spacingX`、
`edgeMaxDiffMm/edgeLimitMm/edgeLimit`、`measurements/measured`、
`lights/photos/lamps`、`riseMm/rise/stepRise/perStep`、`labels/marks/gridLabels`。

### 标注词

- 亮：`lit` / `bright` / `light` / `亮` / `明` / `1`
- 影：`shadow` / `shade` / `dark` / `影` / `阴影` / `0`
- 未判：`unknown` / `unjudged` / `?` / `未判` / `未知` / `2` / 空

### 照片 PNG

灯给 `photo` 路径且不给内联 `labels` 时，CLI 解码 PNG 并在每个格心的
映射像素 `((c+0.5)*W/cols, (r+0.5)*H/rows)` 取亮度
`0.299R+0.587G+0.114B`：`<= photoShadowThreshold`（默认 90）判影，
`>= photoLitThreshold`（默认 160）判亮，之间为未判。
支持 8 位灰度/RGB/灰α/RGBA 与调色板 PNG（非隔行）。

轮廓图按同样的格心映射取 alpha，`alpha >= alphaThreshold` 为轮廓内。
网格铺满整图；若轮廓图与网格同尺寸，采样点恰好落在像素中心。

## 求解与探针

`domain/shadow/solver.js` 把问题建成精确有限域 CSP：

- 每格域：轮廓内 = `tiers`；实测格 = 单值；轮廓外 = `{0}`。
- 共边约束拆成两条差约束 `h_i - h_j <= E`。
- 亮观测对每个上游候选加 `h_q - h_p <= k*rise`。
- 影观测是候选析取 `∨ (h_q - h_p > k*rise)`。

求解器做差约束界传播到不动点、析取可行性检查、MRV 回溯；
逐格合法极值与“总高最小面”用带界剪枝的分支限界求**精确**值
（自检 T1/T1b 用全部档位组合暴力枚举交叉核对）。

输出 `solution.json` 与 `probe.csv` 中每格：

```json
{ "r": 3, "c": 3, "inside": true, "measuredMm": 4,
  "heightMm": 4, "minMm": 3, "maxMm": 4, "determined": false }
```

`determined = (minMm === maxMm)`，即该格在**全部**合法面上高度唯一。
校样面 `surface` 是所有合法面中 `Σ h` 最小的一张（`summary.totalHeightMm`）。

## 法线、真实落影与新灯复查

- `normals-map.png`：用物理格距做中心差分（边界单侧）
  `∂h/∂x=(h[c+1]-h[c-1])/(2·dx)`、`∂h/∂y` 同理用 `dy`，
  按既有切线约定编码 `normalize([-∂h/∂x, +∂h/∂y, 1])` 为 RGB
  （`n*0.5+0.5`）；轮廓外统一 `(128,128,255)`。
- `proof-draft-<灯>.png`：校样面在原照片灯下的斜光稿，法线漫反射
  （沿用 `domain/light.js` 的方位/仰角与 `0.27+0.73·max(0,n·L)`）
  叠加物理落影；网格八向灯的落影逐跳在柱顶中心按 mm 严格比较，
  与观测规则逐格等价（自检 T5 核对）。
- `new-draft-<新灯>.png`：新灯下校样面明暗稿。
- `ambiguity-<新灯>.png` 与 `solution.json -> newLightReports`：
  对每个格心用求解器分别查询“新灯下亮是否可实现 / 影是否可实现”，
  给出 `stableLit`（所有合法面都亮）、`stableShadow`（都影）、
  `mixed`（其它合法面会变）。注意：高度已确定的格，其落影标签仍可能
  因上游未确定柱而 `mixed`。
- `azimuth/elevation` 任意方位新灯只渲染物理光线步进落影稿，
  不做格线合法集分类（报告中 `kind:"free"` 并附说明）。

## 产物清单（shadow-out/）

| 文件 | 内容 |
|---|---|
| `solution.json` | 完整报告：工单回显、逐格探针、校样面、观测复核、新灯分类、产物清单、提示 |
| `probe.csv` | 逐格 `r,c,inside,measured_mm,height_mm,min_mm,max_mm,determined` |
| `height-map.png` | 7… 网格分辨率 8 位灰度高度图（按 `heightMaxMm` 编码，轮廓外 0） |
| `normals-map.png` | 网格分辨率切线空间法线贴图（物理格距） |
| `proof-draft-i-<id>.png` | 每盏照片灯的校样斜光稿（放大 `cellPx`，带格线） |
| `new-draft-i-<id>.png` | 每盏新灯的校样斜光稿 |
| `ambiguity-i-<id>.png` | 新灯逐格稳定性图（暖棕=稳定亮，深灰=稳定影，品红=会变） |
| `conflict.json` | 仅冲突时写出：`kind:"ruler"` 尺规冲突或 `kind:"observations"` 观测冲突，含冲突核 |

## 无解与停烘

- 尺规冲突（`kind:"ruler"`）：格距非正、档位为空/负、高差上限非法、
  实测坐标越界或落在轮廓外、相邻实测高差超过上限、照片灯缺八向来向等。
  报告 `rulerConflicts` 给出具体边与数值。
- 观测冲突（`kind:"observations"`）：全部观测联合无解。诊断先排除尺规，
  再按观测组用删除法求极小不可满足核 `core`（灯、格、标注、候选挡光数），
  并列出牵连灯。典型如：单行网格却要求某格被“来自顶部”的灯投影
  （沿来向零候选），或两灯要求 `h00>h10` 与 `h10>h00` 的循环矛盾。
- CLI 对冲突写 `conflict.json` 并以退出码 `2` 结束；不写任何校样贴图。
  文件/JSON/图像读取错误退出码 `1`。

## 程序化调用

```js
import {runWorkOrder} from './domain/shadow/proof.js';
const result = runWorkOrder(workOrderJson, {
  outline: decodedRgbaImage,        // 可选 {width,height,data:Uint8ClampedArray RGBA}
  photos: [decodedPhoto1, null],    // 与 lights 平行
}, {cellPx: 24, newLights: [{from:'bottom', riseMm:1}]});
if (!result.ok) { console.error(result.conflict); return; }
// result.report 为可 JSON 序列化报告；result.artifacts 为 PNG 编码前图像
// （{filename,width,height,data,channels}），用 tools/png-codec.js 的 encodePng 落盘。
```

浏览器中可直接 import `domain/shadow/proof.js`（核心不依赖 Node API），
自行把 `artifacts` 画到 canvas。

## 验证

```sh
npm run check -- shadow   # 挂在 tools/workflow.js 的 shadow 流程
node tools/shadow-check.js # 完整自检（暴力 oracle / 随机往返 / 冲突 / CLI / 法线）
node tools/make-example.js # 重新生成 examples/hard-shadow 示例资产
```
