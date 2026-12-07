// 硬影反推 · 完整面约束求解器（精确有限域 CSP）。
//
// 变量：网格每格一个定点整数高度 h[id]（mm 的定点表示）。
//   - 轮廓内格域 = 工单高度档；实测格域 = 单值；轮廓外格域 = {0}（无柱）。
// 约束：
//   - 共边高差：|h_i - h_j| <= edgeScaled（拆成两条差约束）
//   - 亮观测：对每个上游候选 q，h_q - h_p <= k*rise（全部成立）
//   - 影观测：候选中至少一个满足 h_q - h_p > k*rise（析取）
// 求解：差约束界传播到不动点 + 析取可行性检查 + MRV 回溯；
// 极值/总高最小用带界剪枝的分支限界，结论对整个合法面集合精确。

import {WorkOrderError, LABEL_CODE, LIT, SHADOW} from './contract.js';
import {traceBlockers, simulateLabelsScaled, codeToLabel} from './geometry.js';

export class ConflictError extends Error {
  constructor(report) {
    super(report.message);
    this.name = 'ConflictError';
    this.conflict = report;
  }
}

// 由归一化工单构造 CSP。
// options.includeObservations=false 时只保留尺规约束（域 + 共边 + 实测）；
// options.excludeGids: Set<string> 删除指定观测组（冲突核诊断用）。
// 观测组 gid 由 灯序号+格坐标 确定性生成，保证多次重建 CSP 时 gid 稳定。
export function buildCsp(order, options = {}) {
  const {rows, cols, inside, measAt, tiersScaled, edgeScaled} = order;
  const N = rows * cols;
  const domains = new Array(N);
  for (let id = 0; id < N; id++) {
    if (measAt[id] >= 0) domains[id] = [measAt[id]];
    else if (!inside[id]) domains[id] = [0];
    else domains[id] = tiersScaled.slice();
  }

  const diffs = []; // {a,b,t,gid?}  要求 model[a]-model[b] <= t
  const ors = [];   // {rels:[{a,b,t}], gid?} 要求至少一个 rel 满足 model[a]-model[b] > t
  const groups = []; // 观测组（一个格心在一盏灯下的一条标注）

  const addDiff = (a, b, t, gid) => diffs.push({a, b, t, gid});

  // 共边高差上限（只约束两个轮廓内实格之间的共享边）。
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const id = r * cols + c;
      if (!inside[id]) continue;
      if (c + 1 < cols) {
        const j = id + 1;
        if (inside[j]) { addDiff(id, j, edgeScaled); addDiff(j, id, edgeScaled); }
      }
      if (r + 1 < rows) {
        const j = id + cols;
        if (inside[j]) { addDiff(id, j, edgeScaled); addDiff(j, id, edgeScaled); }
      }
    }
  }

  if (options.includeObservations !== false) {
    const active = options.excludeGids ?? null;
    const addLight = (light, lightIndex) => {
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const id = r * cols + c;
          const code = light.labels[id];
          if (code !== LABEL_CODE[LIT] && code !== LABEL_CODE[SHADOW]) continue;
          const gid = `g${lightIndex}-${r}-${c}`;
          if (active && active.has(gid)) continue;
          const candidates = traceBlockers(order, light, r, c).map(b => ({
            a: b.id, b: id, t: b.k * light.riseScaled, k: b.k,
          }));
          const group = {
            gid, lightId: light.id, lightIndex, r, c, id,
            label: code === LABEL_CODE[LIT] ? LIT : SHADOW,
            candidateCount: candidates.length,
          };
          groups.push(group);
          if (group.label === LIT) {
            for (const rel of candidates) addDiff(rel.a, rel.b, rel.t, gid);
          } else {
            ors.push({rels: candidates, gid});
          }
        }
      }
    };
    order.lights.forEach((light, i) => addLight(light, i));
  }

  return {order, N, domains, diffs, ors, groups};
}

// 给 CSP 临时追加“某新灯下某格的假设标注”，返回新约束数组视图所需的 extra 描述。
export function observationExtra(order, light, r, c, label) {
  const id = r * order.cols + c;
  const candidates = traceBlockers(order, light, r, c).map(b => ({a: b.id, b: id, t: b.k * light.riseScaled, k: b.k}));
  if (label === LIT) return {diffs: candidates.map(rel => ({...rel})), ors: []};
  return {diffs: [], ors: [{rels: candidates}]};
}

function buildIncident(N, diffs) {
  const incident = Array.from({length: N}, () => []);
  diffs.forEach((d, ci) => { incident[d.a].push(ci); incident[d.b].push(ci); });
  return incident;
}

// 差约束界传播到不动点。返回 false 表示界矛盾。会就地修改 lo/hi。
function propagate(lo, hi, diffs, incident) {
  const N = lo.length;
  const queue = [];
  const queued = new Uint8Array(N);
  for (let v = 0; v < N; v++) { queue.push(v); queued[v] = 1; }
  let head = 0;
  while (head < queue.length) {
    const v = queue[head++];
    queued[v] = 0;
    for (const ci of incident[v]) {
      const d = diffs[ci];
      // h_a - h_b <= t  =>  hi[a] <= hi[b] + t
      const hiA = hi[d.b] + d.t;
      if (hiA < lo[d.a]) return false;
      if (hiA < hi[d.a]) {
        hi[d.a] = hiA;
        if (!queued[d.a]) { queue.push(d.a); queued[d.a] = 1; }
      }
      // 同约束 => h_b >= h_a - t  =>  lo[b] >= lo[a] - t
      const loB = lo[d.a] - d.t;
      if (hi[d.b] < loB) return false;
      if (loB > lo[d.b]) {
        lo[d.b] = loB;
        if (!queued[d.b]) { queue.push(d.b); queued[d.b] = 1; }
      }
    }
  }
  return true;
}

// 析取观测在当前界下是否仍可能满足。
function orsFeasible(lo, hi, ors) {
  for (const o of ors) {
    let possible = false;
    for (const rel of o.rels) {
      if (hi[rel.a] - lo[rel.b] > rel.t) { possible = true; break; } // 严格 >
    }
    if (!possible) return false;
  }
  return true;
}

export function verifyModel(model, diffs, ors) {
  for (const d of diffs) {
    if (model[d.a] - model[d.b] > d.t) return false;
  }
  for (const o of ors) {
    let ok = false;
    for (const rel of o.rels) {
      if (model[rel.a] - model[rel.b] > rel.t) { ok = true; break; }
    }
    if (!ok) return false;
  }
  return true;
}

function initialBounds(domains) {
  const lo = new Array(domains.length), hi = new Array(domains.length);
  domains.forEach((d, i) => { lo[i] = d[0]; hi[i] = d[d.length - 1]; });
  return {lo, hi};
}

function activeValues(domain, lo, hi) {
  const out = [];
  for (const v of domain) if (v >= lo && v <= hi) out.push(v);
  return out;
}

// 叶节点：每格在当前界内只剩唯一一个合法档位；取该档位（而非界的数值）。
function leafModel(domains, lo, hi) {
  const model = new Array(domains.length);
  for (let v = 0; v < domains.length; v++) {
    const vals = activeValues(domains[v], lo[v], hi[v]);
    if (vals.length !== 1) return null;
    model[v] = vals[0];
  }
  return model;
}

// 求一个合法模型；找不到返回 null。extra 用于新灯分类查询。
export function findModel(csp, extra = null) {
  const diffs = extra ? csp.diffs.concat(extra.diffs ?? []) : csp.diffs;
  const ors = extra ? csp.ors.concat(extra.ors ?? []) : csp.ors;
  const {N, domains} = csp;
  const incident = buildIncident(N, diffs);
  const {lo: rootLo, hi: rootHi} = initialBounds(domains);
  const model = new Array(N);

  function dfs(lo, hi) {
    if (!propagate(lo, hi, diffs, incident)) return false;
    if (!orsFeasible(lo, hi, ors)) return false;

    let pick = -1, pickVals = null, pickCount = Infinity, pickDegree = -1;
    for (let v = 0; v < N; v++) {
      const vals = activeValues(domains[v], lo[v], hi[v]);
      if (vals.length === 0) return false;
      if (vals.length > 1) {
        const degree = incident[v].length + (ors.some(o => o.rels.some(r => r.a === v || r.b === v)) ? 1 : 0);
        if (vals.length < pickCount || (vals.length === pickCount && degree > pickDegree)) {
          pick = v; pickVals = vals; pickCount = vals.length; pickDegree = degree;
        }
      }
    }
    if (pick === -1) {
      const leaf = leafModel(domains, lo, hi);
      if (!leaf) return false;
      for (let v = 0; v < N; v++) model[v] = leaf[v];
      return verifyModel(model, diffs, ors);
    }
    for (const value of pickVals) { // 升序：尽快得到低高度解
      const nlo = lo.slice(), nhi = hi.slice();
      nlo[pick] = value; nhi[pick] = value;
      if (dfs(nlo, nhi)) return true;
    }
    return false;
  }

  return dfs(rootLo, rootHi) ? model.slice() : null;
}

// 分支限界优化。objective: {type:'cell', cell, dir:'min'|'max'} 或 {type:'sum'}。
// 返回 {value, model}（value 为定点整数；sum 时为全部格高度之和）。
export function optimize(csp, objective) {
  const diffs = csp.diffs, ors = csp.ors;
  const {N, domains} = csp;
  const incident = buildIncident(N, diffs);
  const {lo: rootLo, hi: rootHi} = initialBounds(domains);

  let best = null;
  let bestModel = null;
  let nodes = 0;
  const NODE_LIMIT = 2_000_000; // 安全阀；超出后抛出以便上层报错而非静默

  function sumLower(lo, hi) {
    let s = 0;
    for (let v = 0; v < N; v++) s += activeValues(domains[v], lo[v], hi[v])[0] ?? lo[v];
    return s;
  }

  function dfs(lo, hi) {
    nodes++;
    if (nodes > NODE_LIMIT) throw new WorkOrderError('observations', `约束搜索超出节点上限（${NODE_LIMIT}），请缩小网格或减少灯光观测。`);
    if (!propagate(lo, hi, diffs, incident)) return;
    if (!orsFeasible(lo, hi, ors)) return;

    // 目标界剪枝。
    if (best !== null) {
      if (objective.type === 'sum') {
        if (sumLower(lo, hi) >= best.value) return; // 只求一张最小面，相等无需再找
      } else if (objective.dir === 'min') {
        const lb = activeValues(domains[objective.cell], lo[objective.cell], hi[objective.cell])[0] ?? lo[objective.cell];
        if (lb >= best.value) return;
      } else {
        const ub = activeValues(domains[objective.cell], lo[objective.cell], hi[objective.cell]).at(-1) ?? hi[objective.cell];
        if (ub <= best.value) return;
      }
    }

    let pick = -1, pickVals = null, pickCount = Infinity, pickDegree = -1;
    for (let v = 0; v < N; v++) {
      const vals = activeValues(domains[v], lo[v], hi[v]);
      if (vals.length === 0) return;
      if (vals.length > 1) {
        const degree = incident[v].length;
        if (vals.length < pickCount || (vals.length === pickCount && degree > pickDegree)) {
          pick = v; pickVals = vals; pickCount = vals.length; pickDegree = degree;
        }
      }
    }

    if (pick === -1) {
      const candidate = leafModel(domains, lo, hi);
      if (!candidate || !verifyModel(candidate, diffs, ors)) return;
      let value;
      if (objective.type === 'sum') value = candidate.reduce((a, b) => a + b, 0);
      else value = candidate[objective.cell];
      if (best === null ||
          (objective.type === 'sum' && value < best.value) ||
          (objective.type === 'cell' && objective.dir === 'min' && value < best.value) ||
          (objective.type === 'cell' && objective.dir === 'max' && value > best.value)) {
        best = {value}; bestModel = candidate;
      }
      return;
    }

    // 分支值顺序：目标格按优化方向；其余升序（利于尽早得到优解）。
    let values = pickVals;
    if (objective.type === 'cell' && pick === objective.cell && objective.dir === 'max') {
      values = pickVals.slice().reverse();
    }
    for (const value of values) {
      const nlo = lo.slice(), nhi = hi.slice();
      nlo[pick] = value; nhi[pick] = value;
      dfs(nlo, nhi);
    }
  }

  dfs(rootLo, rootHi);
  if (!best) return null;
  return {value: best.value, model: bestModel.slice(), nodes};
}

// 直接判定一个 CSP 是否可满足。
export function isFeasible(csp, extra = null) {
  return findModel(csp, extra) !== null;
}

// 尺规层面的直接冲突扫描（实测高在共边上超过高差上限等）。
export function rulerConflicts(order) {
  const {rows, cols, inside, measAt, edgeScaled} = order;
  const out = [];
  const checkEdge = (a, b, ra, ca, rb, cb) => {
    if (measAt[a] >= 0 && measAt[b] >= 0) {
      const diff = Math.abs(measAt[a] - measAt[b]);
      if (diff > edgeScaled) {
        out.push({
          type: 'measurement-edge',
          cells: [{r: ra, c: ca, heightMm: order.measurements.find(m => m.r === ra && m.c === ca)?.mm},
                  {r: rb, c: cb, heightMm: order.measurements.find(m => m.r === rb && m.c === cb)?.mm}],
          diffMm: Number((diff / order.scale).toFixed(order.digits)),
          edgeMaxDiffMm: order.edgeMm,
        });
      }
    }
  };
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const id = r * cols + c;
    if (!inside[id]) continue;
    if (c + 1 < cols && inside[id + 1]) checkEdge(id, id + 1, r, c, r, c + 1);
    if (r + 1 < rows && inside[id + cols]) checkEdge(id, id + cols, r, c, r + 1, c);
  }
  // 影观测没有任何候选挡光格：观测与尺规（方向/网格/轮廓）直接矛盾。
  return out;
}

// 无解诊断：先分尺规 vs 观测，再用删除法求观测组的极小冲突核。
export function diagnose(order, csp) {
  const rc = rulerConflicts(order);
  const rulerOnly = buildCsp(order, {includeObservations: false});
  if (rc.length > 0 || !isFeasible(rulerOnly)) {
    return {
      kind: 'ruler',
      message: '尺规冲突：网格格距、高度档、共边高差上限或实测高之间无解，停止烘焙。',
      rulerConflicts: rc,
      rulerOnlyFeasible: isFeasible(rulerOnly),
    };
  }

  // 灯级牵连：逐灯移除全部观测。
  const byLight = new Map();
  for (const g of csp.groups) {
    if (!byLight.has(g.lightId)) byLight.set(g.lightId, []);
    byLight.get(g.lightId).push(g);
  }
  const implicatedLights = [];
  for (const [lightId, groups] of byLight) {
    const gidSet = new Set(groups.map(g => g.gid));
    const trial = buildCsp(order, {excludeGids: gidSet});
    if (isFeasible(trial)) implicatedLights.push(lightId);
  }

  // 删除法求极小不可满足观测核（按组）：逐组尝试永久删除，
  // 若删除后仍无解则该组冗余（保持删除），否则该组是核的必要成员。
  const core = [];
  const groups = csp.groups;
  const DELETION_BUDGET = 90;
  if (groups.length <= DELETION_BUDGET) {
    const excluded = new Set();
    for (const g of groups) {
      const trialExcluded = new Set(excluded);
      trialExcluded.add(g.gid);
      const trial = buildCsp(order, {excludeGids: trialExcluded});
      if (!isFeasible(trial)) excluded.add(g.gid); // 删去仍无解 => 冗余
    }
    for (const g of groups) if (!excluded.has(g.gid)) core.push(describeGroup(g, order));
  } else {
    for (const lightId of implicatedLights) {
      for (const g of byLight.get(lightId)) core.push(describeGroup(g, order));
    }
  }

  const reasons = core.map(g => {
    if (g.label === SHADOW && g.candidateCount === 0) return `灯 ${g.lightId} 格 [${g.r},${g.c}] 标影，但沿来向没有任何轮廓内柱顶可挡光`;
    if (g.label === SHADOW) return `灯 ${g.lightId} 格 [${g.r},${g.c}] 的影观测无法被任何合法高度满足`;
    return `灯 ${g.lightId} 格 [${g.r},${g.c}] 的亮观测与其它观测/尺规冲突`;
  });
  return {
    kind: 'observations',
    message: `观测冲突：全部灯照片的亮/影标注与尺规约束联合无解，停止烘焙。${reasons.length ? ' 冲突焦点：' + reasons.slice(0, 4).join('；') + '。' : ''}`,
    implicatedLights,
    core,
  };
}

function describeGroup(g, order) {
  const light = order.lights.find(l => l.id === g.lightId);
  return {
    lightId: g.lightId,
    direction: light ? light.dirName : null,
    riseMm: light ? light.riseMm : null,
    r: g.r, c: g.c,
    label: g.label,
    candidateBlockers: g.candidateCount,
  };
}

// 完整分析：可行性 → 逐格极值/确定性 → 总高最小校样 → 新灯复查。
export function analyzeOrder(order, options = {}) {
  const csp = buildCsp(order);
  const proofModel = findModel(csp);
  if (!proofModel) {
    throw new ConflictError(diagnose(order, csp));
  }

  const N = order.rows * order.cols;
  const probes = new Array(N);
  for (let id = 0; id < N; id++) {
    const mn = optimize(csp, {type: 'cell', cell: id, dir: 'min'});
    const mx = optimize(csp, {type: 'cell', cell: id, dir: 'max'});
    if (!mn || !mx) throw new ConflictError({kind: 'observations', message: `格 ${id} 极值搜索失败，约束可能无解。`});
    probes[id] = {
      id, r: Math.floor(id / order.cols), c: id % order.cols,
      inside: Boolean(order.inside[id]),
      measuredScaled: order.measAt[id] >= 0 ? order.measAt[id] : null,
      minScaled: mn.value, maxScaled: mx.value,
      determined: mn.value === mx.value,
    };
  }

  const sum = optimize(csp, {type: 'sum'});
  if (!sum) throw new ConflictError({kind: 'observations', message: '最小总高面搜索失败，约束可能无解。'});
  const model = sum.model;
  if (!verifyModel(model, csp.diffs, csp.ors)) {
    throw new ConflictError({kind: 'observations', message: '校样面未通过约束复核。'});
  }

  // 用同一求解器独立复核：校样必须满足全部观测（重新模拟由 proof 层做）。
  const observationCheck = checkObservationLabels(order, model);
  const newLightChecks = (options.newLights ?? order.newLights ?? []).map(light => {
    if (!light.step) {
      // 任意方位/仰角灯只用于斜光稿渲染与真实落影，不参与格线约束的逐格合法集分类。
      return {lightId: light.id, direction: light.dirName, kind: 'free',
        azimuth: light.az ?? null, elevation: light.el ?? null, riseMm: light.riseMm,
        classification: null, counts: null, cells: null,
        note: '任意方位灯按物理光线步进渲染；合法面逐格稳定性仅对行/列/对角灯精确给出。'};
    }
    return classifyNewLight(order, csp, light, model);
  });

  return {
    order, csp,
    proofScaled: model,
    totalScaled: sum.value,
    probes,
    observationCheck,
    newLightChecks,
  };
}

// 校样面对所有已装灯的标签复核（返回每灯一致/不一致明细）。
export function checkObservationLabels(order, model) {
  return order.lights.map(light => {
    const simulated = simulateLabelsScaled(model, order, light);
    const mismatches = [];
    let matched = 0;
    for (let id = 0; id < order.rows * order.cols; id++) {
      const observedCode = light.labels[id];
      if (observedCode !== LABEL_CODE[LIT] && observedCode !== LABEL_CODE[SHADOW]) continue;
      const simLabel = codeToLabel(simulated[id]);
      const obsLabel = codeToLabel(observedCode);
      if (simLabel === obsLabel) matched++;
      else mismatches.push({r: Math.floor(id / order.cols), c: id % order.cols, observed: obsLabel, simulated: simLabel});
    }
    return {lightId: light.id, direction: light.dirName, checked: matched + mismatches.length, matched, mismatches};
  });
}

// 新灯下逐格分类：selected=校样面标签；legal=stableLit/stableShadow/mixed（整个合法面集合）。
export function classifyNewLight(order, csp, light, proofModel) {
  const selectedCodes = simulateLabelsScaled(proofModel, order, light);
  const cells = new Array(order.rows * order.cols);
  const counts = {stableLit: 0, stableShadow: 0, mixed: 0};
  for (let r = 0; r < order.rows; r++) {
    for (let c = 0; c < order.cols; c++) {
      const id = r * order.cols + c;
      const litExtra = observationExtra(order, light, r, c, LIT);
      const shadowExtra = observationExtra(order, light, r, c, SHADOW);
      const litPossible = findModel(csp, litExtra) !== null;
      const shadowPossible = findModel(csp, shadowExtra) !== null;
      let legal;
      if (litPossible && shadowPossible) legal = 'mixed';
      else if (shadowPossible) legal = 'stableShadow';
      else legal = 'stableLit';
      counts[legal]++;
      cells[id] = {r, c, inside: Boolean(order.inside[id]), selected: codeToLabel(selectedCodes[id]), legal};
    }
  }
  return {lightId: light.id, direction: light.dirName, kind: light.kind,
    azimuth: light.az ?? null, elevation: light.el ?? null,
    riseMm: light.riseMm, counts, cells};
}
