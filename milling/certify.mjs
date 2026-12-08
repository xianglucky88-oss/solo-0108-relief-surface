// 离线认证：以强启发式为种子，用无节点上限压力的精确 DFS 求演示工单的最优计划，
// 结果写入 out/certify.json（供交付计划采用与最优性声明）。
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadWorkOrder } from './src/schema.js';
import { buildGraphs } from './src/geom.js';
import { exactSolve, heuristicSolve } from './src/solve.js';

const here = dirname(fileURLToPath(import.meta.url));
mkdirSync(join(here, 'out'), { recursive: true });
const C = loadWorkOrder(join(here, 'workorder.demo.json'));
const graphs = buildGraphs(C);
console.error('[certify] heuristic seed...');
const hx = heuristicSolve(C, graphs, { beam: 3000 });
console.error('[certify] seed vol', hx.volumeRemoved.toFixed(4), 'steps', hx.totalSteps, 'trips', hx.trips.length);
const t0 = Date.now();
const ex = exactSolve(C, graphs, { warm: false, seed: hx, maxNodes: 120_000_000 });
const out = {
  at: new Date().toISOString(),
  elapsedMs: Date.now() - t0,
  status: ex.status,
  optimal: ex.optimal,
  nodes: ex.nodes,
  capped: ex.capped,
  volumeRemoved: ex.volumeRemoved,
  totalSteps: ex.totalSteps,
  trips: ex.trips,
  residual: ex.residual,
  heuristicSeed: { volumeRemoved: hx.volumeRemoved, totalSteps: hx.totalSteps, trips: hx.trips },
};
writeFileSync(join(here, 'out', 'certify.json'), JSON.stringify(out, null, 2));
console.log('[certify] DONE', ex.status, 'nodes', ex.nodes, 'ms', ex.elapsedMs, 'vol', ex.volumeRemoved.toFixed(4), 'steps', ex.totalSteps, 'trips', ex.trips.length);
