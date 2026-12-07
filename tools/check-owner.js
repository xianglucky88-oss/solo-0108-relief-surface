import {readFileSync} from 'node:fs';
import {decodePng} from '../tools/png.js';
import {defaultWorkOrder, prepareSurface, solveHoop, renderPieceRGBA} from '../domain/hoop.js';
import {textureToScaleU} from '../domain/hoop-grid.js';

const wo = defaultWorkOrder();
const surf = prepareSurface(wo);
const {plan} = solveHoop(wo, surf.result);
const grid = surf.grid;

// 1) 直接检查渲染函数输出的 alpha 覆盖 x 分布
for (const [piece, file] of [['P1', 'out/hoop-A-lit.png'], ['P2', 'out/hoop-B-lit.png']]) {
  const img = decodePng(readFileSync(file));
  const xs = new Array(img.width).fill(0);
  let opaque = 0;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    if (img.data[(y * img.width + x) * 4 + 3] > 0) { xs[x]++; opaque++; }
  }
  const ranges = [];
  let start = -1;
  for (let x = 0; x <= img.width; x++) {
    if (x < img.width && xs[x] > 0) { if (start < 0) start = x; }
    else if (start >= 0) { ranges.push([start, x - 1]); start = -1; }
  }
  console.log(file, 'opaque px', opaque, 'x-ranges', ranges);
}

// 2) 用核心渲染器在内存中复算，并逐像素核对归属
const a = renderPieceRGBA(wo, surf.result, plan, 'P1', 'lit');
const b = renderPieceRGBA(wo, surf.result, plan, 'P2', 'lit');
const owner = Array.from({length: grid.rows}, () => new Array(grid.columns).fill(null));
for (const pr of plan.pieces) for (const row of pr.rowCells) for (const c of row.cells) owner[row.r][c] = pr.id;
let mism = 0;
for (let y = 0; y < surf.result.height; y++) {
  const r = Math.min(grid.rows - 1, Math.floor((y * grid.rows) / surf.result.height));
  for (let x = 0; x < surf.result.width; x++) {
    const t = ((x + 0.5) / surf.result.width) * grid.columns;
    const u = textureToScaleU(grid, t);
    const c = Math.floor(u) % grid.columns;
    const expect = owner[r][c];
    const ia = a.data[(y * a.width + x) * 4 + 3] > 0;
    const ib = b.data[(y * b.width + x) * 4 + 3] > 0;
    const srcCover = surf.result.mask[y * surf.result.width + x] === 1;
    if (expect === 'P1' && srcCover && !ia) mism++;
    if (expect === 'P2' && srcCover && !ib) mism++;
    if (expect === 'P1' && ib) mism++;
    if (expect === 'P2' && ia) mism++;
  }
}
console.log('ownership mismatches:', mism);

// 3) 打印 r0 的 owner 与关键映射
const r0 = plan.rows[0];
console.log('r0 edges', r0.edges, 'P1 cells', r0.widths[0].columns, 'P2 cells head/tail', r0.widths[1].columns.slice(0, 8), '...', r0.widths[1].columns.slice(-8));
console.log('installCells', grid.installCells, 'dir', grid.direction);
for (const x of [20, 30, 40, 80, 90, 120, 200, 300, 380]) {
  const t = ((x + 0.5) / 384) * 48;
  const u = textureToScaleU(grid, t);
  console.log(`x=${x} t=${t.toFixed(2)} u=${u.toFixed(2)} cell=${Math.floor(u) % 48} owner r0=${owner[0][Math.floor(u) % 48]}`);
}
