// 开发巡检：校验工单、打印各层合法图/入口分量、可达底与区域计数，并计时精确求解。
import { loadWorkOrder, cellXY } from './src/schema.js';
import { buildGraphs, buildFit, reachableEnvelope, classifyRegions } from './src/geom.js';
import { exactSolve } from './src/solve.js';

const woPath = process.argv[2] ?? new URL('./workorder.demo.json', import.meta.url).pathname;
const C = loadWorkOrder(woPath);
console.log('WO', C.id, `${C.W}x${C.H}`, 'dx', C.dx, 'dy', C.dy, 'area', C.cellArea, 'budget', C.budget, 'tool', C.toolOffsets.length, '格');
const graphs = buildGraphs(C);
for (let l = 0; l < C.layers.length; l++) {
  const g = graphs[l];
  const legalCount = g.legal.reduce((a, b) => a + b, 0);
  const e = C.entry[l];
  console.log(`层 ${l} ${C.layers[l].id} z=${C.layers[l].z} 入口 ${cellXY(e, C.W)} legal=${g.legal[e]} 合法刀心=${legalCount} 入口分量=${g.component.size}`);
}
const fit = buildFit(C);
console.log('fit 格数', fit.reduce((a, b) => a + b, 0), '/', C.W * C.H, ' 无贴合格:',
  [...Array(C.W * C.H).keys()].filter(c => !fit[c]).map(c => cellXY(c, C.W).join('')).join(' '));
const reach = reachableEnvelope(C, graphs);
const reachableCells = [...Array(C.W * C.H).keys()].filter(c => Number.isFinite(reach.reachH[c]));
console.log('可达格数', reachableCells.length);
const ex = exactSolve(C, graphs, { maxNodes: 2_000_000 });
console.log('EXACT', ex.status, 'nodes', ex.nodes, 'ms', ex.elapsedMs, 'vol', ex.volumeRemoved.toFixed(3), 'steps', ex.totalSteps, 'trips', ex.trips.length);
for (const t of ex.trips) console.log('  trip layer', t.layer, C.layers[t.layer].id, 'len', t.path.length - 1, 'path', t.path.map(p => cellXY(p, C.W).join(',')).join(' '));
const regions = classifyRegions(C, Float64Array.from(ex.residual), reach, fit);
console.log('regions', regions.counts);
console.log('labels grid (target null=.) :');
const sym = { clamped: 'X', nofit: 'F', unreachable: 'U', 'reachable-unplanned': 'G', planned: '.', hole: 'H' };
for (let y = 0; y < C.H; y++) {
  let line = '';
  for (let x = 0; x < C.W; x++) line += sym[regions.cells[y * C.W + x].label] ?? '?';
  console.log(line);
}
console.log('target grid:');
for (let y = 0; y < C.H; y++) console.log(C.target.slice(y * C.W, (y + 1) * C.W).map(t => t === null ? ' .' : String(t).padStart(2)).join(''));
console.log('reachH grid:');
for (let y = 0; y < C.H; y++) console.log(Array.from(reach.reachH.slice(y * C.W, (y + 1) * C.W)).map(v => Number.isFinite(v) ? String(Math.round(v * 10) / 10).padStart(4) : '  ∞').join(''));
console.log('planH grid:');
for (let y = 0; y < C.H; y++) console.log(ex.residual.slice(y * C.W, (y + 1) * C.W).map(v => String(Math.round(v * 10) / 10).padStart(4)).join(''));
