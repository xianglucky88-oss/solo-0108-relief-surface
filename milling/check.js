// 铣削套件独立校验：
//  1) 演示工单：精确求解必须穷尽最优，导出记录必须被收件端接受且体积一致；
//  2) 七个违规案例必须按最先违规趟号/刀位拒收；
//  3) 微型随机工单上，exactSolve 与独立暴力枚举（逐 walk 序列、无剪枝）的最优体积/步数一致；
//  4) 体积公式、无料孔零去料、毫米格距法线数值与孔透明。
// 运行：node milling/check.js   （退出码非 0 表示失败）
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadWorkOrder, normalizeWorkOrder } from './src/schema.js';
import { buildGraphs, buildFit, reachableEnvelope, classifyRegions, surfaceNormals } from './src/geom.js';
import { exactSolve, simulateTrips } from './src/solve.js';
import { verifyLog, planToLog } from './src/receiver.js';
import { buildRejectCases } from './src/cases.js';

const here = dirname(fileURLToPath(import.meta.url));
let failures = 0, count = 0;
async function test(name, fn) {
  try { await fn(); count++; console.log(`通过 ${name}`); }
  catch (e) { failures++; console.error(`失败 ${name}\n  ${e.stack || e.message}`); }
}

// ---------- 1) 演示工单端到端 ----------
const C = loadWorkOrder(join(here, 'workorder.demo.json'));
const graphs = buildGraphs(C);
const ex = exactSolve(C, graphs, { maxNodes: 6_000_000, warmBeam: 800 });

await test('演示工单精确搜索穷尽并给出最优', () => {
  assert.equal(ex.optimal, true, `status=${ex.status} nodes=${ex.nodes}`);
  assert.ok(ex.nodes > 0);
  const sim = simulateTrips(C, ex.trips);
  assert.ok(Math.abs(sim.volume - ex.volumeRemoved) < 1e-6);
  assert.ok(sim.steps <= C.budget);
});

await test('演示计划导出的机走记录被收件端接受且残料/体积一致', () => {
  const log = planToLog(ex, C);
  const r = verifyLog(C, log);
  assert.equal(r.accepted, true, JSON.stringify(r.firstViolation));
  assert.equal(r.totalSteps, ex.totalSteps);
  assert.ok(Math.abs(r.volumeRemoved - ex.volumeRemoved) < 1e-6);
  assert.deepEqual(r.residual.map(v => Math.round(v * 1e9) / 1e9), ex.residual.map(v => Math.round(v * 1e9) / 1e9));
});

await test('演示工单六类区域全部出现', () => {
  const fit = buildFit(C);
  const reach = reachableEnvelope(C, graphs);
  const regions = classifyRegions(C, Float64Array.from(ex.residual), reach, fit);
  for (const k of ['clamped', 'nofit', 'unreachable', 'reachable-unplanned', 'hole', 'planned']) {
    assert.ok((regions.counts[k] ?? 0) > 0, `缺少区域 ${k}: ${JSON.stringify(regions.counts)}`);
  }
});

// ---------- 2) 违规案例 ----------
const cases = buildRejectCases(C, graphs);
for (const rc of cases) {
  await test(`拒收案例 ${rc.name} → ${rc.expect.code} 第${rc.expect.trip}趟 ${JSON.stringify(rc.expect.position)}`, () => {
    const r = verifyLog(C, rc.log);
    assert.equal(r.accepted, false, '应当拒收');
    const v = r.firstViolation;
    assert.equal(v.code, rc.expect.code, `code=${v.code} msg=${v.message}`);
    assert.equal(v.trip, rc.expect.trip);
    assert.deepEqual(v.position, rc.expect.position);
    if (rc.expect.usedSteps !== undefined) assert.equal(v.usedSteps, rc.expect.usedSteps);
  });
}

// ---------- 3) 独立暴力预言机 vs exactSolve（微型工单） ----------
function bruteClosedWalks(C, l, B, graphs) {
  const e = C.entry[l];
  const g = graphs[l];
  const walks = new Map();
  const dfs = (p, path, used) => {
    if (p === e) { const key = path.join(','); if (!walks.has(key)) walks.set(key, { path: path.slice(), cost: used }); }
    if (used >= B) return;
    for (const q of g.adj[p]) {
      if (used + 1 > B) continue;
      path.push(q); dfs(q, path, used + 1); path.pop();
    }
  };
  dfs(e, [e], 0);
  return [...walks.values()];
}
function bruteOptimum(C) {
  const graphs = buildGraphs(C);
  const perLayer = C.layers.map((l, i) => bruteClosedWalks(C, i, C.budget, graphs));
  let best = { vol: -1, steps: Infinity, trips: null };
  const chosen = new Array(C.layers.length).fill(null);
  (function rec(l, used) {
    if (l === C.layers.length) {
      const trips = chosen.filter(Boolean);
      const sim = simulateTrips(C, trips);
      if (sim.steps <= C.budget && (sim.volume > best.vol + 1e-9 || (Math.abs(sim.volume - best.vol) <= 1e-9 && sim.steps < best.steps))) {
        best = { vol: sim.volume, steps: sim.steps, trips: trips.map(t => ({ layer: t.layer, path: t.path.slice() })) };
      }
      return;
    }
    rec(l + 1, used);
    for (const w of perLayer[l]) {
      if (used + w.cost > C.budget) continue;
      chosen[l] = { layer: l, path: w.path };
      rec(l + 1, used + w.cost);
      chosen[l] = null;
    }
  })(0, 0);
  return best;
}
function tinyWO(seed) {
  const W = 4, H = 4;
  const target = Array.from({ length: H }, () => [2, 2, 2, 2]);
  const clamps = seed % 2 ? [[2, 2]] : [];
  if (seed === 2) target[1][1] = 3;
  return normalizeWorkOrder({
    id: `tiny-${seed}`,
    grid: { width: W, height: H, stepX: 2, stepY: 1 },
    stock: [[4, 4, 4, 4], [4, 4, 4, 4], [4, 4, 4, 4], [4, 4, 4, 4]],
    target,
    layers: [{ id: 'A', z: 3 }, { id: 'B', z: 2 }],
    entries: [[0, 0], [3, 3]],
    clamps,
    tool: { cells: [[0, 0]] },
    budget: { steps: seed === 3 ? 6 : 5 },
  });
}
for (const seed of [0, 1, 2, 3]) {
  await test(`微型工单 #${seed} 精确解 == 暴力枚举最优`, () => {
    const T = tinyWO(seed);
    const tg = buildGraphs(T);
    const exT = exactSolve(T, tg, { warm: false, maxNodes: 5_000_000 });
    assert.equal(exT.optimal, true, `exact 未穷尽 status=${exT.status}`);
    const bf = bruteOptimum(T);
    assert.ok(bf.trips, '暴力枚举应有解');
    assert.ok(Math.abs(exT.volumeRemoved - bf.vol) < 1e-6, `体积不一致 exact=${exT.volumeRemoved} brute=${bf.vol}`);
    assert.equal(exT.totalSteps, bf.steps, `步数不一致 exact=${exT.totalSteps} brute=${bf.steps}`);
    const r = verifyLog(T, planToLog(exT, T));
    assert.equal(r.accepted, true, JSON.stringify(r.firstViolation));
  });
}

// ---------- 4) 体积 / 无料孔 / 法线 ----------
await test('体积=格面积×料高减少；无料孔覆盖不计去料', () => {
  const T = normalizeWorkOrder({
    id: 'vol', grid: { width: 2, height: 2, stepX: 2, stepY: 1 },
    stock: [[4, 4], [4, 0]],
    target: [[2, 2], [2, null]],
    layers: [{ id: 'A', z: 2 }],
    entries: [[0, 0]], clamps: [], tool: { cells: [[0, 0]] }, budget: { steps: 4 },
  });
  const idxPath = [0, 1, 3, 2, 0];
  const log = { format: 'relief-machine-log/1', workorderId: T.id, trips: [{ tripNo: 1, layer: 'A', steps: 4, retracted: true, path: idxPath.map(i => [i % 2, Math.floor(i / 2)]) }] };
  const r = verifyLog(T, log);
  assert.equal(r.accepted, true, JSON.stringify(r.firstViolation));
  assert.ok(Math.abs(r.volumeRemoved - 12) < 1e-6, `vol=${r.volumeRemoved}`);
  assert.equal(r.residual[3], 0);
});

await test('法线按毫米格距取差：线性坡 h=2+x 时 n≈(-0.4472,0,0.8944)', () => {
  const T = normalizeWorkOrder({
    id: 'n', grid: { width: 5, height: 3, stepX: 2, stepY: 1 },
    stock: Array.from({ length: 3 }, () => [8, 8, 8, 8, 8]),
    target: Array.from({ length: 3 }, () => [2, 3, 4, 5, 6]),
    layers: [{ id: 'A', z: 2 }],
    entries: [[0, 0]], clamps: [], tool: { cells: [[0, 0]] }, budget: { steps: 100 },
  });
  const h = Float64Array.from([2, 3, 4, 5, 6, 2, 3, 4, 5, 6, 2, 3, 4, 5, 6]);
  const n = surfaceNormals(T, h);
  const c = 1 * 5 + 2;
  assert.ok(Math.abs(n[c][0] + 1 / Math.sqrt(5)) < 1e-9, `nx=${n[c]?.[0]}`);
  assert.ok(Math.abs(n[c][2] - 2 / Math.sqrt(5)) < 1e-9);
  assert.deepEqual(n[0], [-1 / Math.sqrt(5), 0, 2 / Math.sqrt(5)]); // 边界单侧 dx=2
});

await test('孔格法线透明（target=null 与残料0 均为 null）；平面场朝上', () => {
  const T = normalizeWorkOrder({
    id: 'hole-n', grid: { width: 3, height: 3, stepX: 1, stepY: 1 },
    stock: [[5, 5, 5], [5, 5, 5], [5, 5, 5]],
    target: [[2, 2, 2], [2, null, 2], [2, 2, 2]],
    layers: [{ id: 'A', z: 2 }], entries: [[1, 1]], clamps: [], tool: { cells: [[0, 0]] }, budget: { steps: 10 },
  });
  const h = Float64Array.from([2, 2, 2, 2, 3, 2, 2, 2, 2]); // 中心孔位仍有残料3，但 target=null
  const n = surfaceNormals(T, h);
  assert.equal(n[4], null); // 目标孔透明
  const flat = surfaceNormals(T, Float64Array.from([2, 2, 2, 2, 2, 2, 2, 2, 2]));
  for (const v of flat) if (v) assert.deepEqual(v, [0, 0, 1]);
  const T2 = normalizeWorkOrder({
    id: 'zero-h', grid: { width: 2, height: 2, stepX: 1, stepY: 1 },
    stock: [[4, 4], [4, 4]], target: [[2, 2], [2, 2]],
    layers: [{ id: 'A', z: 2 }], entries: [[0, 0]], clamps: [], tool: { cells: [[0, 0]] }, budget: { steps: 10 },
  });
  const n2 = surfaceNormals(T2, Float64Array.from([0, 0, 0, 0]));
  assert.ok(n2.every(v => v === null)); // 残料为 0 的实切面无表面 → 透明
});

console.log(`\n${count} 项检查通过，${failures} 项失败。`);
process.exit(failures ? 1 : 0);
