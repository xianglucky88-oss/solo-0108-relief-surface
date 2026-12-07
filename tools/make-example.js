// 生成 examples/hard-shadow 示例工单：7×7 毫米格网、块状透明轮廓、
// 一张已知真面（平滑丘体）按三盏灯的严格挡光规则生成硬影照片 PNG，
// 并刻意把若干格心标为“未判”（灰）。产物可直接用 `npm run example:shadow` 烘焙。
//
// 用法：node tools/make-example.js

import {mkdirSync, writeFileSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {encodePng} from './png-codec.js';
import {normalizeOrder} from '../domain/shadow/contract.js';
import {simulateLabelsScaled} from '../domain/shadow/geometry.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const outDir = join(root, 'examples', 'hard-shadow');
const photoDir = join(outDir, 'photos');
mkdirSync(photoDir, {recursive: true});

const R = 7, C = 7, DX = 3, DY = 3;

// 轮廓内实格掩码（棱形丘座）。
const maskRows = [
  '0001000',
  '0011100',
  '0111110',
  '1111111',
  '1111111',
  '0111110',
  '0011100',
];
const inside = maskRows.flatMap(row => [...row].map(ch => Number(ch)));

// 已知真面（mm，高度档 0..4，共边差 ≤ 2）。
const trueMm = [
  0, 0, 0, 1, 0, 0, 0,
  0, 0, 1, 2, 1, 0, 0,
  0, 1, 2, 3, 2, 1, 0,
  1, 2, 3, 4, 3, 2, 1,
  1, 2, 3, 3, 3, 2, 1,
  0, 1, 2, 3, 2, 1, 0,
  0, 0, 1, 2, 1, 0, 0,
];

// 轮廓 PNG：每格放大为 20×20 不透明块（透明格 alpha=0），保证按格心采样精确复原。
const PX = 20;
const outline = {width: C * PX, height: R * PX, data: new Uint8ClampedArray(C * PX * R * PX * 4)};
for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
  const alpha = inside[r * C + c] ? 255 : 0;
  for (let y = 0; y < PX; y++) for (let x = 0; x < PX; x++) {
    const px = c * PX + x, py = r * PX + y;
    const i = (py * C * PX + px) * 4;
    outline.data[i] = 228; outline.data[i + 1] = 183; outline.data[i + 2] = 127; outline.data[i + 3] = alpha;
  }
}
writeFileSync(join(outDir, 'outline.png'), encodePng(outline));

const workOrder = {
  format: 'qiling-shadow-workorder/1',
  id: 'crest-7x7',
  description: '棱丘硬影反推示例：三灯照片（含未判格）+ 两个新灯复查 + 一个任意方位渲染灯。',
  grid: {rows: R, cols: C, dxMm: DX, dyMm: DY},
  tiers: [0, 1, 2, 3, 4],
  edgeMaxDiffMm: 2,
  alphaThreshold: 128,
  heightMaxMm: 4,
  cellPx: 28,
  outline: 'outline.png',
  measurements: {'3,3': 4, '2,3': 3},
  lights: [
    {id: 'L1-top', from: 'top', riseMm: 0.5, photo: 'photos/L1-top.png'},
    {id: 'L2-left', from: 'left', riseMm: 0.6, photo: 'photos/L2-left.png'},
    {id: 'L3-nw', from: 'top-left', riseMm: 0.75, photo: 'photos/L3-nw.png'},
  ],
  newLights: [
    {id: 'N1-bottom', from: 'bottom', riseMm: 0.5},
    {id: 'N2-se', from: 'bottom-right', riseMm: 0.6},
    {id: 'N3-free', azimuth: 205, elevation: 28},
  ],
};

// 归一化仅为取得定点尺度与灯结构，再用生产模拟器生成照片标签。
const order = normalizeOrder(workOrder, {outline});
const trueScaled = trueMm.map(v => v * order.scale);
// 刻意未判的格（按灯选择不同位置，且都在轮廓内）。
const unknownByLight = [
  new Set([1 * C + 2, 5 * C + 4]),
  new Set([2 * C + 1, 4 * C + 5]),
  new Set([3 * C + 3, 6 * C + 3]), // 中心实测格也允许照片未判（实测高另作约束）
];
const photoColor = code => (code === 2 ? [18, 20, 26] : code === 1 ? [238, 232, 220] : [128, 128, 128]);

workOrder.lights.forEach((light, li) => {
  const codes = simulateLabelsScaled(trueScaled, order, order.lights[li]);
  const photo = {width: C, height: R, data: new Uint8ClampedArray(R * C * 4)};
  for (let id = 0; id < R * C; id++) {
    const code = unknownByLight[li].has(id) ? 0 : codes[id];
    const [r, g, b] = photoColor(code);
    photo.data[id * 4] = r; photo.data[id * 4 + 1] = g; photo.data[id * 4 + 2] = b; photo.data[id * 4 + 3] = 255;
  }
  writeFileSync(join(outDir, light.photo), encodePng(photo));
  const counts = {lit: 0, shadow: 0, unknown: 0};
  for (const code of photo.data) { /* no-op */ }
  for (let id = 0; id < R * C; id++) {
    const v = photo.data[id * 4];
    if (v <= 90) counts.shadow++;
    else if (v >= 160) counts.lit++;
    else counts.unknown++;
  }
  console.log(`${light.id}: 照片 ${light.photo} 亮${counts.lit} 影${counts.shadow} 未判${counts.unknown}`);
});

writeFileSync(join(outDir, 'workorder.json'), JSON.stringify(workOrder, null, 2) + '\n');
console.log(`示例工单已写入 ${join(outDir, 'workorder.json')}`);
