// 生成演示工单 workorder.demo.json（本次预审的“同一工单”实例，可重复运行）。
// 紧凑 9×7 实例，刻意覆盖：边界+刀头导致的角格“放不下”、夹具颚/挡轨“受夹”、
// 挡轨隔出的右侧“送不到”袋、无料孔(blank=0 可过刀不计去料)、目标孔(target=null)、
// 6 个切层与逐层入口、横 2.0mm / 纵 1.0mm 格距、紧预算（产生“可达但未列入计划”）。
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));

const W = 9, H = 7, DX = 2.0, DY = 1.0;
const BLANK = 8.0;

// 目标实面：椭圆浮雕环带，整数料高 2..6
const target = Array.from({ length: H }, () => new Array(W).fill(2));
const cx = 4, cy = 3, rx = 3.1, ry = 2.2;
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const q = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
  if (q <= 1) target[y][x] = 2 + Math.round(4 * Math.sqrt(Math.max(0, 1 - q)));
}
// 两个峰值孔：(3,3) 是已存在无料孔；(4,3) 仍有料待铣
target[3][3] = null;
target[3][4] = null;

// 料坯：整体 8mm；(3,3) 为无料孔
const stock = Array.from({ length: H }, () => new Array(W).fill(BLANK));
stock[3][3] = 0;

// 夹具：左上颚、右下颚、x=5 纵向挡料轨（隔出右侧刀心袋）
const clamps = [
  [0, 0], [1, 0], [0, 1],     // 左上颚
  [8, 6], [7, 6], [8, 5],     // 右下颚
  [5, 1], [5, 2], [5, 3], [5, 4], [5, 5], // 挡料轨
];

const tool = { shape: 'plus', radius: 1 }; // 刀心 + 四共边格 = 5 格

const layers = [{ id: 'Z7', z: 7 }, { id: 'Z6', z: 6 }, { id: 'Z5', z: 5 },
{ id: 'Z4', z: 4 }, { id: 'Z3', z: 3 }, { id: 'Z2', z: 2 }];

// 逐层入口初值（用 inspect/校验结果微调）
const entries = [
  [3, 1], // Z7
  [2, 2], // Z6
  [2, 5], // Z5
  [1, 5], // Z4
  [1, 5], // Z3：左区唯一合法深刀心（单点分量）
  [1, 5], // Z2 最深层：同一入口，落刀即把低场切到目标 2mm
];

const wo = {
  format: 'relief-milling-workorder/1',
  id: 'solo-0108-relief-task5-demo',
  description: '浮雕小样预审工单：9×7 格，横距2.0mm 纵距1.0mm，十字刀头，6 切层，含夹具颚与挡轨、孔与紧预算。',
  units: { length: 'mm', volume: 'mm^3' },
  grid: { width: W, height: H, stepX: DX, stepY: DY },
  stock: { height: BLANK, cells: stock },
  target: { cells: target },
  layers,
  entries,
  clamps,
  tool,
  budget: { steps: 18 },
};

writeFileSync(join(here, 'workorder.demo.json'), JSON.stringify(wo, null, 2) + '\n', 'utf8');
console.log('wrote', join(here, 'workorder.demo.json'));
