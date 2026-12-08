// 行程优化器
// 结构结论（WLOG）：同一层的任意多趟闭合行程可拼接成一趟同层闭合 walk，
// 步数与足迹并集完全不变；因此最优计划可表示为“每个切层至多一趟”，
// 按切层清单从高到低选择（允许跳过），每趟是 G_l 中从入口出发并回到入口的闭合 walk。
//
// exactSolve：对全部合法计划做带支配剪枝与安全上界的 DFS，返回可证明最优；
// heuristicSolve：蛇形/DFS 遍历候选 + 束搜索 + 局部改进，用于大规模工单兜底。

import { placement } from './schema.js';
import { applyTrip, volumeOf } from './geom.js';

const EPSV = 1e-6; // mm^3 比较容差

function codeAlphabet(C) {
  const vals = new Set();
  for (const v of C.blank) vals.add(v);
  for (const l of C.layers) vals.add(l.z);
  const list = [...vals].sort((a, b) => a - b);
  return { list, codeOf: new Map(list.map((v, i) => [v, i])) };
}

function heightKey(h, codeOf) {
  let k = '';
  for (let i = 0; i < h.length; i++) k += `${codeOf.get(h[i]) ?? '?'}|`;
  return k;
}

function cutAt(C, h, p, l) {
  const r = placement(C, p, l);
  const h2 = Float64Array.from(h);
  const z = C.layers[l].z;
  for (const c of r.cells) if (z < h2[c]) h2[c] = z;
  return h2;
}

// 后缀（第 l..m-1 层）不计步数可达底，用于安全上界
function suffixFloors(C, graphs) {
  const m = C.layers.length, N = C.W * C.H;
  const out = [];
  let floor = new Array(N).fill(Infinity);
  for (let l = m - 1; l >= 0; l--) {
    const g = graphs[l];
    const nf = floor.slice();
    for (const p of g.component) for (const c of g.placeCache.get(p)) {
      if (C.layers[l].z < nf[c]) nf[c] = C.layers[l].z;
    }
    floor = nf;
    out[l] = Float64Array.from(floor.map((z, c) => Number.isFinite(z) ? Math.min(C.blank[c], z) : C.blank[c]));
  }
  return out;
}

export function exactSolve(C, graphs, opts = {}) {
  const B = C.budget, m = C.layers.length;
  const { codeOf } = codeAlphabet(C);
  const suf = suffixFloors(C, graphs);
  const maxNodes = opts.maxNodes ?? 4_000_000;
  const memoLimit = opts.memoLimit ?? 600_000;
  const started = Date.now();
  let nodes = 0, capped = false;
  let memoSize = 0;

  // 初始 incumbent：优先用外部给定种子，否则跑启发式热身
  let best;
  if (opts.seed) {
    const sim = simulateTrips(C, opts.seed.trips);
    best = { vol: sim.volume, steps: sim.steps, trips: opts.seed.trips.map(t => ({ layer: t.layer, path: t.path.slice() })) };
  } else if (opts.warm !== false) {
    const warm = heuristicSolve(C, graphs, { beam: opts.warmBeam ?? 400 });
    best = { vol: warm.volumeRemoved, steps: warm.totalSteps, trips: warm.trips.map(t => ({ layer: t.layer, path: t.path.slice() })) };
  } else {
    best = { vol: 0, steps: 0, trips: [] };
  }

  const boundarySeen = new Map(); // key -> 最小 used
  const walkSeen = new Map();
  const stack = [];

  function considerStop(h, used) {
    const vol = volumeOf(C, h);
    if (vol > best.vol + EPSV || (Math.abs(vol - best.vol) <= EPSV && used < best.steps)) {
      best = { vol, steps: used, trips: stack.map(t => ({ layer: t.layer, path: t.path.slice() })) };
    }
  }

  function ubBound(h, l) {
    const floor = suf[Math.min(l, m - 1)];
    let add = 0;
    for (let c = 0; c < h.length; c++) {
      const d = h[c] - floor[c];
      if (d > 0) add += C.cellArea * d;
    }
    return volumeOf(C, h) + add;
  }

  function boundary(l, h, used) {
    if (++nodes > maxNodes) { capped = true; return; }
    considerStop(h, used); // 在任意层边界收工（后续层全部跳过）
    if (capped || l >= m) return;

    const key = `B${l}#${heightKey(h, codeOf)}`;
    const prev = boundarySeen.get(key);
    if (prev !== undefined && prev <= used) return;
    if (boundarySeen.size < memoLimit) { boundarySeen.set(key, used); memoSize++; }
    else boundarySeen.set(key, used); // 内存受限时仍更新已存在键（get 命中），不新增

    if (ubBound(h, l) < best.vol - EPSV) return;

    // 跳过本层
    boundary(l + 1, h, used);
    if (capped) return;

    // 本层一趟：入口落刀（0 进给步，足迹即生效）
    const e = C.entry[l];
    if (!graphs[l].legal[e]) return;
    const h1 = cutAt(C, h, e, l);
    const trip = { layer: l, path: [e] };
    stack.push(trip);
    walk(l, e, h1, used, trip);
    stack.pop();
  }

  function walk(l, p, h, used, trip) {
    if (++nodes > maxNodes) { capped = true; return; }
    const e = C.entry[l];
    const g = graphs[l];

    // 回到入口即可撤刀、进入下一层边界（路径闭合）
    if (p === e) boundary(l + 1, h, used);
    if (capped) return;

    const key = `W${l}#${p}#${heightKey(h, codeOf)}`;
    const prev = walkSeen.get(key);
    if (prev !== undefined && prev <= used) return;
    if (walkSeen.size < memoLimit) walkSeen.set(key, used);
    else if (prev === undefined) { /* 内存上限：不再登记新状态，仅保留已有键 */ }

    if (ubBound(h, l) < best.vol - EPSV) return;

    for (const q of g.adj[p]) {
      const nu = used + 1;
      if (nu > B) continue;
      const back = g.dist[q] === Infinity ? 1e9 : g.dist[q]; // q 到入口的最短共边步数（无向）
      if (nu + back > B) continue; // 保留回程预算，保证能回到入口撤刀
      const h2 = cutAt(C, h, q, l);
      trip.path.push(q);
      walk(l, q, h2, nu, trip);
      trip.path.pop();
      if (capped) return;
    }
  }

  boundary(0, Float64Array.from(C.blank), 0);

  // 用最优 trips 重算残料，保证输出自洽
  const residual = Float64Array.from(C.blank);
  for (const t of best.trips) applyTrip(C, residual, t.layer, t.path);
  const vol = volumeOf(C, residual);
  const steps = best.trips.reduce((a, t) => a + t.path.length - 1, 0);
  return {
    status: capped ? 'heuristic-capped' : 'optimal',
    optimal: !capped,
    nodes, capped,
    elapsedMs: Date.now() - started,
    budget: B,
    totalSteps: steps,
    volumeRemoved: vol,
    tieBreakSteps: best.steps,
    trips: best.trips,
    residual: Array.from(residual),
  };
}

// ---------- 启发式 / 大规模兜底 ----------

export function shortestPath(g, from, to) {
  if (from === to) return [from];
  const prev = new Map([[from, null]]);
  const q = [from];
  for (let i = 0; i < q.length; i++) {
    const p = q[i];
    for (const np of g.adj[p] ?? []) {
      if (prev.has(np)) continue;
      prev.set(np, p);
      if (np === to) {
        const path = [to]; let cur = to;
        while (prev.get(cur) !== null) { cur = prev.get(cur); path.push(cur); }
        return path.reverse();
      }
      q.push(np);
    }
  }
  return null;
}

function concatRoute(parts) {
  const seq = [];
  for (const part of parts) {
    if (!part) return null;
    for (const p of part) {
      if (seq.length && seq[seq.length - 1] === p) continue;
      seq.push(p);
    }
  }
  return seq;
}

function validClosedRoute(C, g, l, path) {
  const e = C.entry[l];
  if (!Array.isArray(path) || path.length === 0) return null;
  if (path[0] !== e || path[path.length - 1] !== e) return null;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    const [ax, ay] = [a % C.W, Math.floor(a / C.W)];
    const [bx, by] = [b % C.W, Math.floor(b / C.W)];
    if (Math.abs(ax - bx) + Math.abs(ay - by) !== 1) return null;
    if (!g.legal[b]) return null;
  }
  if (!g.legal[path[0]]) return null;
  return path;
}

// 沿一条直线（行或列）扫过所有合法连续段，段间用最短路连接
function lineSweepRoute(C, g, l, orient, fixed, from, to) {
  const parts = [];
  const lines = [];
  if (orient === 'row') {
    const y = fixed;
    const runs = [];
    let run = null;
    for (let x = 0; x < C.W; x++) {
      const p = y * C.W + x;
      if (g.legal[p]) { if (!run) run = []; run.push(p); }
      else if (run) { runs.push(run); run = null; }
    }
    if (run) runs.push(run);
    lines.push(...runs);
  } else {
    const x = fixed;
    const runs = []; let run = null;
    for (let y = 0; y < C.H; y++) {
      const p = y * C.W + x;
      if (g.legal[p]) { if (!run) run = []; run.push(p); }
      else if (run) { runs.push(run); run = null; }
    }
    if (run) runs.push(run);
    lines.push(...runs);
  }
  if (!lines.length) return null;
  let cur = from;
  for (let li = 0; li < lines.length; li++) {
    let run = lines[li];
    // 方向选择：让 run 靠近 cur 的一端先进入
    const dHead = Math.abs((run[0] % C.W) - (cur % C.W)) + Math.abs(Math.floor(run[0] / C.W) - Math.floor(cur / C.W));
    const dTail = Math.abs((run[run.length - 1] % C.W) - (cur % C.W)) + Math.abs(Math.floor(run[run.length - 1] / C.W) - Math.floor(cur / C.W));
    if (dTail < dHead) run = run.slice().reverse();
    const connector = shortestPath(g, cur, run[0]);
    if (!connector) return null;
    parts.push(connector, run);
    cur = run[run.length - 1];
  }
  const back = shortestPath(g, cur, C.entry[l]);
  if (!back) return null;
  parts.push(back);
  return validClosedRoute(C, g, l, concatRoute(parts));
}

// 覆盖整个入口分量的 DFS 闭合巡游（生成树边往返）
function dfsTourRoute(C, g, l) {
  const e = C.entry[l];
  if (!g.legal[e]) return null;
  const seq = [e];
  const seen = new Set([e]);
  const dfs = (p) => {
    for (const q of g.adj[p]) {
      if (seen.has(q)) continue;
      seen.add(q);
      seq.push(q);
      dfs(q);
      seq.push(p); // 沿树边返回
    }
  };
  dfs(e);
  return validClosedRoute(C, g, l, seq);
}

// 奖励贪心闭合 walk（带回程储备），奖励按当前高度场的本层边际去料
function greedyRewardRoute(C, g, l, h, cap) {
  const e = C.entry[l], z = C.layers[l].z;
  const covered = new Set();
  const path = [e];
  let p = e, moves = 0;
  const rewardOf = (q) => {
    const r = placement(C, q, l);
    let gain = 0;
    for (const c of r.cells) if (!covered.has(c)) {
      const d = h[c] - z;
      if (d > 0) gain += C.cellArea * d;
    }
    return gain;
  };
  const mark = (q) => { for (const c of placement(C, q, l).cells) covered.add(c); };
  mark(e);
  while (moves < cap) {
    let bestQ = null, bestScore = -1, bestHome = Infinity;
    for (const q of g.adj[p]) {
      const home = g.dist[q] === Infinity ? 1e9 : g.dist[q];
      if (moves + 1 + home > cap) continue;
      const score = rewardOf(q);
      if (score > bestScore + 1e-9 || (Math.abs(score - bestScore) <= 1e-9 && home < bestHome)) {
        bestScore = score; bestQ = q; bestHome = home;
      }
    }
    if (bestQ === null) break;
    path.push(bestQ); mark(bestQ); p = bestQ; moves++;
    if (p === e) break;
  }
  // 沿最短路回入口
  if (p !== e) {
    const back = shortestPath(g, p, e);
    if (!back) return null;
    for (const q of back.slice(1)) {
      if (moves + 1 > cap) return null;
      path.push(q); mark(q); p = q; moves++;
    }
  }
  return validClosedRoute(C, g, l, path);
}

const structuralCache = new WeakMap();

// 与高度场无关的结构候选（蛇形/扫线/DFS 巡游/入口），按图缓存
export function structuralRoutes(C, g, l) {
  let byLayer = structuralCache.get(g);
  if (!byLayer) { byLayer = new Map(); structuralCache.set(g, byLayer); }
  if (byLayer.has(l)) return byLayer.get(l);
  const out = new Map();
  const add = (path, tag) => {
    const r = validClosedRoute(C, g, l, path);
    if (!r) return;
    const cost = r.length - 1;
    const key = r.join(',');
    if (!out.has(key)) out.set(key, { path: r, cost, tag });
  };
  add([C.entry[l]], 'entry');
  for (let y = 0; y < C.H; y++) add(lineSweepRoute(C, g, l, 'row', y, C.entry[l], 'fwd'), `row-y${y}`);
  for (let x = 0; x < C.W; x++) add(lineSweepRoute(C, g, l, 'col', x, C.entry[l], 'fwd'), `col-x${x}`);
  for (let y0 = 0; y0 < C.H; y0++) for (let y1 = y0 + 1; y1 < C.H; y1++) {
    const parts = [];
    let cur = C.entry[l];
    for (let y = y0; y <= y1; y++) {
      const r = lineSweepRoute(C, g, l, 'row', y, cur, 'fwd');
      if (!r) { parts.length = 0; break; }
      const seq = r.slice(0, -1);
      parts.push(seq);
      cur = seq[seq.length - 1];
    }
    if (parts.length) {
      const back = shortestPath(g, cur, C.entry[l]);
      if (back) add(concatRoute([...parts, back]), `rows-${y0}-${y1}`);
    }
  }
  for (let x0 = 0; x0 < C.W; x0++) for (let x1 = x0 + 1; x1 < C.W; x1++) {
    const parts = [];
    let cur = C.entry[l];
    for (let x = x0; x <= x1; x++) {
      const r = lineSweepRoute(C, g, l, 'col', x, cur, 'fwd');
      if (!r) { parts.length = 0; break; }
      const seq = r.slice(0, -1);
      parts.push(seq);
      cur = seq[seq.length - 1];
    }
    if (parts.length) {
      const back = shortestPath(g, cur, C.entry[l]);
      if (back) add(concatRoute([...parts, back]), `cols-${x0}-${x1}`);
    }
  }
  add(dfsTourRoute(C, g, l), 'dfs-tour');
  const list = [...out.values()].sort((a, b) => a.cost - b.cost);
  byLayer.set(l, list);
  return list;
}

export function candidateRoutes(C, g, l, h, cap) {
  const out = structuralRoutes(C, g, l).filter(rt => rt.cost <= cap);
  if (h) {
    const gr = greedyRewardRoute(C, g, l, h, cap);
    if (gr) {
      const cost = gr.length - 1;
      if (cost <= cap && !out.some(rt => rt.path.join(',') === gr.join(','))) {
        out.push({ path: gr, cost, tag: 'greedy-reward' });
        out.sort((a, b) => a.cost - b.cost);
      }
    }
  }
  return out;
}

export function simulateTrips(C, trips) {
  const h = Float64Array.from(C.blank);
  for (const t of trips) applyTrip(C, h, t.layer, t.path);
  return { h, volume: volumeOf(C, h), steps: trips.reduce((a, t) => a + t.path.length - 1, 0) };
}

export function heuristicSolve(C, graphs, opts = {}) {
  const K = opts.beam ?? 1200;
  let beam = [{ used: 0, h: Float64Array.from(C.blank), trips: [] }];
  for (let l = 0; l < C.layers.length; l++) {
    const next = [];
    const g = graphs[l];
    for (const st of beam) {
      // 跳过该层
      next.push(st);
      const routes = candidateRoutes(C, g, l, st.h, C.budget - st.used);
      for (const rt of routes) {
        if (st.used + rt.cost > C.budget) continue;
        const h2 = Float64Array.from(st.h);
        applyTrip(C, h2, l, rt.path);
        next.push({ used: st.used + rt.cost, h: h2, trips: [...st.trips, { layer: l, path: rt.path.slice() }] });
      }
    }
    // 排序：已实现体积 + 后缀上界
    const suf = suffixFloors(C, graphs);
    const ranked = next.map(st => {
      const floor = suf[l + 1] ?? null;
      let ub = volumeOf(C, st.h);
      if (floor) for (let c = 0; c < st.h.length; c++) { const d = st.h[c] - floor[c]; if (d > 0) ub += C.cellArea * d; }
      return { st, score: ub };
    });
    ranked.sort((a, b) => b.score - a.score || a.st.used - b.st.used);
    beam = ranked.slice(0, K).map(r => r.st);
  }
  let best = beam
    .map(st => ({ vol: volumeOf(C, st.h), steps: st.used, trips: st.trips }))
    .sort((a, b) => b.vol - a.vol || a.steps - b.steps)[0]
    ?? { vol: 0, steps: 0, trips: [] };

  // 局部改进：单趟替换/插入/删除
  let improved = true, rounds = 0;
  while (improved && rounds++ < 4) {
    improved = false;
    const baseTrips = best.trips;
    const tryTrips = (trips) => {
      const sim = simulateTrips(C, trips);
      if (sim.steps > C.budget) return null;
      if (sim.volume > best.vol + EPSV || (Math.abs(sim.volume - best.vol) <= EPSV && sim.steps < best.steps)) {
        best = { vol: sim.volume, steps: sim.steps, trips: trips.map(t => ({ layer: t.layer, path: t.path.slice() })) };
        improved = true;
        return true;
      }
      return false;
    };
    // 替换每个已选层的路线
    for (let ti = 0; ti < baseTrips.length; ti++) {
      const t = baseTrips[ti];
      // 该趟之前的高度场
      const prefix = baseTrips.slice(0, ti);
      const hPre = simulateTrips(C, prefix).h;
      const routes = candidateRoutes(C, graphs[t.layer], t.layer, hPre, C.budget);
      for (const rt of routes) {
        const cand = baseTrips.map((x, i) => i === ti ? { layer: t.layer, path: rt.path.slice() } : x);
        tryTrips(cand);
      }
    }
    // 为每个跳过的层插入候选
    const chosenLayers = new Set(baseTrips.map(t => t.layer));
    for (let l = 0; l < C.layers.length; l++) {
      if (chosenLayers.has(l)) continue;
      const hPre = simulateTrips(C, baseTrips.filter(t => t.layer < l)).h;
      const routes = candidateRoutes(C, graphs[l], l, hPre, C.budget);
      for (const rt of routes.slice(0, 40)) {
        const cand = [...baseTrips, { layer: l, path: rt.path.slice() }].sort((a, b) => a.layer - b.layer);
        tryTrips(cand);
      }
    }
    // 删除某趟
    for (let ti = 0; ti < baseTrips.length; ti++) {
      tryTrips(baseTrips.filter((_, i) => i !== ti));
    }
  }
  const bestPlan = best;
  const sim = simulateTrips(C, bestPlan.trips);
  return { status: 'heuristic', optimal: false, totalSteps: bestPlan.steps, volumeRemoved: bestPlan.vol, trips: bestPlan.trips, residual: Array.from(sim.h) };
}

export function solvePlan(C, graphs, opts = {}) {
  const preferExact = opts.exact !== false;
  if (preferExact) {
    const ex = exactSolve(C, graphs, opts);
    if (ex.optimal) return ex;
    // 精确搜索触顶：若其 incumbent 不差于启发式则采用 exact 的 best，否则用启发式
    const hx = heuristicSolve(C, graphs);
    if (ex.volumeRemoved >= hx.volumeRemoved - EPSV && ex.totalSteps <= hx.totalSteps + 1) {
      ex.status = 'best-effort-exact-cap';
      return ex;
    }
    return hx;
  }
  return heuristicSolve(C, graphs);
}
