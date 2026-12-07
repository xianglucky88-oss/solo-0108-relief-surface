// 圆周浮雕 -> 两片套箍：工单模型、实收曲面采样、精确切边优化与独立验收。
//
// 术语与裁决口径（对应任务书每一条）：
//  - 共同刻度起线 originEdge=0、方向 direction、安装角 installAngleDeg 全流程唯一映射；
//  - 两个接头各有一个互不交叠的格边刻度区 zone=[start,end]（含端点）；
//  - 逐行禁位 forbidden[row].edges 为该行不得选用的格边；
//  - 每行在 J1/J2 两区各选一条格边 a_r/b_r；
//  - 两片弧宽按底圆真实弧长 = 环绕格数 * dx 校验，过零片用 forwardCells 环绕计数；
//  - 邻行同一接头错格 |e_{r+1}-e_r| <= maxRowShift；
//  - 夹具在每个接头两侧各压 press.arcLength 的弧带；压带内实收高度（高加在底半径上，
//    即烘焙高度 h）不得超过 press.heightLimit；
//  - 目标：全套 4 条/行 压带覆盖浮雕的面积量最小，成本 = 覆盖弧长 * 轴向行距 dy；
//    四条压带独立求和，同一处被多条压带覆盖时重复计；
//  - 装回审计：每行两片格列恰好 partition 全 N 列（无缺格/重格），切边均为合法刻度边；
//  - 接头两侧读数、法线、照明全部取自 bake() 的实收曲面。

import {bake} from './project.js';
import {buildCircumStrip} from './circumference.js';
import {probe} from './probe.js';
import {preview} from './preview.js';
import {lighting, vector} from './light.js';
import {
  TAU, resolveScale, integer, number, wrapEdge, forwardCells,
  circularIntervalSegments, textureToScaleU, edgeToPixelX,
  rowPixelBand, EPS,
} from './hoop-grid.js';

export const PLAN_FORMAT = 'hoop-plan/1';
export const VERDICT_FORMAT = 'hoop-verdict/1';

/** 内置默认工单：参数齐备的具体实例（无外部工单文件时使用）。 */
export function defaultWorkOrder() {
  const N = 48;
  const R0 = 60;
  return {
    format: 'gongdan/hoop-split/1',
    id: 'GD-HOOP-2026-1207-01',
    title: '圆周浮雕两片套箍切分工单（默认实例）',
    units: {arc: 'mm（底半径 R0 上的真实弧长）', axial: 'mm', angle: 'deg', height: 'mm（底半径之上）', area: 'mm²'},
    scale: {
      columns: N,
      rows: 24,
      baseRadius: R0,
      arcPitch: Number((TAU * R0 / N).toFixed(12)), // 5π ≈ 7.853981634 mm/格
      axialPitch: 8,
      originEdge: 0,
      direction: 1,            // 1=格边索引沿光栅列增大方向递增；-1=反向
      installAngleDeg: 30,     // 安装角：纹样相对共同起线的角偏移（=4 格），保留不改
    },
    bake: {threshold: 128, width: 10, depth: 7, shape: 'soft', samplesPerCellX: 8, samplesPerCellY: 8},
    joints: [
      {id: 'J1', name: '接头一', zone: {start: 6, end: 10}},
      {id: 'J2', name: '接头二', zone: {start: 12, end: 17}},
    ],
    // 逐行禁位（格边索引，对该行两个区同时生效；两区不交叠所以无歧义）。
    forbidden: [
      {row: 2, edges: [6]},
      {row: 6, edges: [16, 17]},
      {row: 10, edges: [8, 12]},
      {row: 14, edges: [10]},
      {row: 18, edges: [12, 13]},
      {row: 21, edges: [15]},
    ],
    // 两片弧宽上下限（mm，真实弧长）。P1 为 J1→J2 顺刻度短弧（约 6–10 格）；
    // P2 为 J2→J1 过零长弧（约 38–42 格），两片弧长之和恰为整周 C。
    pieceLimits: [
      {id: 'P1', name: '套箍甲（短弧）', fromJoint: 'J1', toJoint: 'J2', minArc: 46, maxArc: 80},
      {id: 'P2', name: '套箍乙（过零长片）', fromJoint: 'J2', toJoint: 'J1', minArc: 296, maxArc: 332},
    ],
    maxRowShift: 2,
    press: {arcLength: 20, heightLimit: 4.5},
    lighting: {azimuth: 135, elevation: 35},
    artwork: {
      // 与工单刻度对齐的圆周浮雕构图：三条波状周脊、两排凸苞、上下细脊、
      // 两个接头注册槽（轴向低通道）与若干孔洞。
      bands: [
        {v: 4.2, half: 1.45, wave: 0.55, period: 12, phase: 0},
        {v: 12.0, half: 1.7, wave: 0.7, period: 8, phase: 1.1},
        {v: 19.6, half: 1.45, wave: 0.5, period: 12, phase: 2.2},
      ],
      bosses: [
        {u0: 1.5, count: 12, v: 8.0, ru: 1.7, rv: 2.3, shift: 0.25, vPeriod: 12},
        {u0: 4.5, count: 12, v: 16.0, ru: 1.7, rv: 2.3, shift: -0.25, vPeriod: 12},
      ],
      ribs: [
        {v: 0.8, half: 0.45, wobble: 0.25, period: 6},
        {v: 23.2, half: 0.45, wobble: 0.25, period: 6, phase: 1},
      ],
      channels: [
        {from: 5.7, to: 10.3},
        {from: 12.7, to: 17.3},
      ],
      holes: [
        {u: 24.0, v: 12.0, ru: 1.4, rv: 2.2},
        {u: 0.2, v: 12.0, ru: 1.2, rv: 2.0},
        {u: 30.0, v: 5.2, ru: 1.1, rv: 1.6},
        {u: 38.5, v: 18.5, ru: 1.2, rv: 1.5},
      ],
    },
  };
}

function cloneWo(wo) {
  return JSON.parse(JSON.stringify(wo));
}

/** 工单校验：结构、区间、禁位、限宽、压边参数全部合法；返回解析后的刻度网格。 */
export function validateWorkOrder(wo) {
  if (!wo || typeof wo !== 'object') throw new Error('工单不是对象。');
  if (wo.format !== 'gongdan/hoop-split/1') throw new Error('工单 format 必须是 gongdan/hoop-split/1。');
  const grid = resolveScale(wo.scale);
  const N = grid.columns;
  if (!wo.bake || !['soft', 'straight'].includes(wo.bake.shape)) throw new Error('工单缺少有效的坡形 bake.shape。');
  integer(wo.bake.threshold, 'bake.threshold');
  if (wo.bake.threshold < 1 || wo.bake.threshold > 255) throw new Error('阈值须在 1..255。');
  number(wo.bake.width, 'bake.width', 0.1, 64);
  number(wo.bake.depth, 'bake.depth', 0.25, 30);
  if (!Array.isArray(wo.joints) || wo.joints.length !== 2) throw new Error('工单必须恰好给出两个接头。');
  const ids = wo.joints.map(j => j.id);
  if (ids[0] === ids[1]) throw new Error('两个接头 id 不得相同。');
  const zones = wo.joints.map(j => {
    if (!j.zone || !Number.isInteger(j.zone.start) || !Number.isInteger(j.zone.end)) {
      throw new Error(`接头 ${j.id} 的刻度区必须是整数格边区间。`);
    }
    if (j.zone.start < 0 || j.zone.end >= N || j.zone.start > j.zone.end) {
      throw new Error(`接头 ${j.id} 刻度区越界或反向：[${j.zone.start},${j.zone.end}]，N=${N}。`);
    }
    return j.zone;
  });
  // 两接头刻度区互不交叠（闭区间）。
  const overlap = !(zones[0].end < zones[1].start || zones[1].end < zones[0].start);
  if (overlap) throw new Error('两个接头的刻度区必须互不交叠。');
  if (!Array.isArray(wo.forbidden)) throw new Error('工单必须给出逐行禁位列表（可为空）。');
  const forbiddenByRow = new Map();
  for (const item of wo.forbidden) {
    const r = integer(item.row, 'forbidden.row');
    if (r < 0 || r >= grid.rows) throw new Error(`禁位行号 ${r} 越界（共 ${grid.rows} 行）。`);
    if (!Array.isArray(item.edges)) throw new Error(`第 ${r} 行禁位 edges 必须是数组。`);
    const set = forbiddenByRow.get(r) ?? new Set();
    for (const e of item.edges) {
      const ei = integer(e, 'forbidden.edges');
      if (ei < 0 || ei >= N) throw new Error(`第 ${r} 行禁位格边 ${ei} 越界。`);
      set.add(ei);
    }
    forbiddenByRow.set(r, set);
  }
  if (!Array.isArray(wo.pieceLimits) || wo.pieceLimits.length !== 2) throw new Error('工单必须给出两片弧宽上下限。');
  for (const p of wo.pieceLimits) {
    if (!ids.includes(p.fromJoint) || !ids.includes(p.toJoint) || p.fromJoint === p.toJoint) {
      throw new Error(`片 ${p.id} 的弧宽起止接头无效。`);
    }
    number(p.minArc, `pieceLimits.${p.id}.minArc`, 0, grid.circumference);
    number(p.maxArc, `pieceLimits.${p.id}.maxArc`, 0, grid.circumference);
    if (p.minArc > p.maxArc) throw new Error(`片 ${p.id} 弧宽下限大于上限。`);
  }
  integer(wo.maxRowShift, 'maxRowShift');
  if (wo.maxRowShift < 0 || wo.maxRowShift >= N) throw new Error('邻行最大错格越界。');
  if (!wo.press) throw new Error('工单缺少压边参数 press。');
  number(wo.press.arcLength, 'press.arcLength', 1e-6, grid.circumference);
  number(wo.press.heightLimit, 'press.heightLimit', 0, 1000);
  return {wo, grid, forbiddenByRow};
}

/** 用工单内置构图生成底图并走工坊烘焙，得到实收曲面。 */
export function prepareSurface(wo, sourceImage = null) {
  const {grid} = validateWorkOrder(wo);
  let image;
  if (sourceImage) {
    image = sourceImage;
  } else {
    const built = buildCircumStrip(wo);
    image = built.image;
  }
  const result = bake(image, wo.bake);
  return {wo, grid, image, result, ...buildSampling(result, grid, wo)};
}

/**
 * 预计算每个网格行带内、每个光栅列的：
 *  - covFrac：该行带内 mask=1 的像素比例（用于积分覆盖弧长）；
 *  - maxH / maxHY：该行带内该列的最大烘焙高度及所在像素行（限高校验与读数）。
 */
export function buildSampling(result, grid, wo) {
  const W = result.width, H = result.height, M = grid.rows;
  const colArc = grid.circumference / W; // 每个光栅列在底圆上的弧宽
  const cov = new Float64Array(M * W);
  const maxH = new Float64Array(M * W);
  const maxY = new Int32Array(M * W);
  for (let r = 0; r < M; r++) {
    const {y0, y1} = rowPixelBand(H, M, r);
    const bandRows = Math.max(1, y1 - y0);
    for (let x = 0; x < W; x++) {
      let covered = 0, hmax = 0, hy = y0;
      for (let y = y0; y < y1; y++) {
        const i = y * W + x;
        if (result.mask[i]) covered++;
        const h = result.heights[i];
        if (h > hmax) { hmax = h; hy = y; }
      }
      cov[r * W + x] = covered / bandRows;
      maxH[r * W + x] = hmax;
      maxY[r * W + x] = hy;
    }
  }
  return {cov, maxH, maxY, colArc};
}

/** 光栅列 x 的中心在刻度弧坐标系中的位置（mm，[0,C)）与半弧宽。 */
function columnArcCenter(surf, x) {
  const {grid, result} = surf;
  const tCenter = ((x + 0.5) / result.width) * grid.columns;
  const u = textureToScaleU(grid, tCenter);
  return {center: u * grid.arcPitch, half: surf.colArc / 2};
}

/** 列圆区间与 [a,b] 线性弧段的重叠弧长（mm）。 */
function columnOverlap(center, half, a, b, C) {
  let overlap = 0;
  for (const k of [-1, 0, 1]) {
    const cl = center - half + k * C;
    const cr = center + half + k * C;
    overlap += Math.max(0, Math.min(cr, b) - Math.max(cl, a));
  }
  return overlap;
}

/**
 * 评估某行某接头某条格边的单侧压带。
 * @param side -1 = 接头刻度减小侧区间 [s-P,s]；+1 = 增大侧 [s,s+P]
 */
export function evaluateStrip(surf, r, jointId, edge, side) {
  const {wo, grid, result, cov, maxH, maxY, colArc} = surf;
  const C = grid.circumference, W = result.width;
  const P = wo.press.arcLength;
  const sEdge = wrapEdge(edge, grid.columns) * grid.arcPitch;
  const lo = side === -1 ? sEdge - P : sEdge;
  const hi = side === -1 ? sEdge : sEdge + P;
  const segments = circularIntervalSegments(lo, hi, C);
  let coveredArc = 0;
  let coveredArcCenter = 0;
  let hmax = 0;
  let hmaxAt = {x: -1, y: -1};
  const yc = Math.min(result.height - 1, Math.floor((rowPixelBand(result.height, grid.rows, r).y0 +
    rowPixelBand(result.height, grid.rows, r).y1) / 2));
  for (const seg of segments) {
    for (let x = 0; x < W; x++) {
      const {center, half} = columnArcCenter(surf, x);
      const overlap = columnOverlap(center, half, seg.start, seg.end, C);
      if (overlap <= EPS) continue;
      coveredArc += overlap * cov[r * W + x];
      // 中心线口径：取行中心像素的覆盖（报告交叉核对用）。
      if (result.mask[yc * W + x]) coveredArcCenter += overlap;
      const h = maxH[r * W + x];
      if (h > hmax) {
        hmax = h;
        hmaxAt = {x, y: maxY[r * W + x]};
      }
    }
  }
  const cost = coveredArc * grid.axialPitch;
  const limit = wo.press.heightLimit;
  return {
    r, jointId, edge, side,
    intervals: segments.map(s => [Number(s.start.toFixed(6)), Number(s.end.toFixed(6))]),
    pressArc: P,
    coveredArcMm: Number(coveredArc.toFixed(6)),
    coveredArcCenterMm: Number(coveredArcCenter.toFixed(6)),
    costMm2: Number(cost.toFixed(6)),
    hmaxMm: Number(hmax.toFixed(6)),
    outerRadiusMaxMm: Number((grid.baseRadius + hmax).toFixed(6)),
    hmaxAt,
    heightLimit: limit,
    capOk: hmax <= limit + 1e-9,
  };
}

/** 一个候选格边在该行的完整压边账（接头两侧各一条）。 */
export function evaluateEdgeCandidate(surf, r, jointId, edge) {
  const minus = evaluateStrip(surf, r, jointId, edge, -1);
  const plus = evaluateStrip(surf, r, jointId, edge, 1);
  return {
    r, jointId, edge,
    minus, plus,
    costMm2: minus.costMm2 + plus.costMm2,
    hmaxMm: Math.max(minus.hmaxMm, plus.hmaxMm),
    capOk: minus.capOk && plus.capOk,
  };
}

function forbiddenSet(validated, r) {
  return validated.forbiddenByRow.get(r) ?? new Set();
}

/** 构造每行每接头的候选集（区间 ∩ 非禁位 ∩ 限高可行）及其压边账。 */
export function buildAnalysis(wo, result) {
  const validated = validateWorkOrder(wo);
  if (!result || !result.width || !result.height || !result.mask || !result.heights) {
    throw new Error('buildAnalysis 需要 bake() 产出的实收曲面结果。');
  }
  const sampling = buildSampling(result, validated.grid, wo);
  const surface = {wo: validated.wo, grid: validated.grid, result, ...sampling};
  const candidates = [];
  for (let r = 0; r < validated.grid.rows; r++) {
    const banned = forbiddenSet(validated, r);
    const row = {r, joints: {}};
    for (const j of validated.wo.joints) {
      const list = [];
      for (let e = j.zone.start; e <= j.zone.end; e++) {
        if (banned.has(e)) continue;
        const cand = evaluateEdgeCandidate(surface, r, j.id, e);
        list.push(cand);
      }
      row.joints[j.id] = list;
    }
    candidates.push(row);
  }
  return {surface, candidates, validated};
}

/** 计算某行两片的真实弧宽（环绕格数 * dx），返回逐片信息。 */
export function rowPieceWidths(wo, grid, a, b) {
  return wo.pieceLimits.map(p => {
    const fromEdge = p.fromJoint === wo.joints[0].id ? a : b;
    const toEdge = p.toJoint === wo.joints[0].id ? a : b;
    // 统一按“from 接头边 -> to 接头边”的刻度正向环绕计数。
    const from = p.fromJoint === wo.joints[0].id ? a : b;
    const to = p.toJoint === wo.joints[0].id ? a : b;
    const cells = forwardCells(from, to, grid.columns);
    const arcMm = cells * grid.arcPitch;
    // 该片格列集合是否经过刻度 0（过零片判定）。
    const columns = [];
    for (let k = 0; k < cells; k++) columns.push(wrapEdge(from + k, grid.columns));
    return {
      id: p.id, name: p.name, fromJoint: p.fromJoint, toJoint: p.toJoint,
      fromEdge: from, toEdge: to, cells, arcMm: Number(arcMm.toFixed(6)),
      minArc: p.minArc, maxArc: p.maxArc,
      widthOk: arcMm >= p.minArc - 1e-9 && arcMm <= p.maxArc + 1e-9,
      crossesOrigin: columns.includes(0), columns,
    };
  });
}

/**
 * 精确求解：状态 = 每行 (J1边 a, J2边 b)；同行用两片弧宽上下限耦合，
 * 邻行用两个接头各自的最大错格耦合。分层动态规划求全局最小压边覆盖成本。
 * 复杂度 O(M * |A|*|B| * (2K+1)^2)，默认实例下数万次转移。
 */
export function solveHoop(wo, result) {
  const {surface, candidates, validated} = buildAnalysis(wo, result);
  const grid = validated.grid;
  const K = wo.maxRowShift;
  const J1 = wo.joints[0].id, J2 = wo.joints[1].id;
  const rows = grid.rows;
  let states = new Map(); // key `${a}|${b}` -> dp 节点
  let transitionCount = 0;
  const dpLayers = [];
  for (let r = 0; r < rows; r++) {
    const A = candidates[r].joints[J1];
    const B = candidates[r].joints[J2];
    const next = new Map();
    for (const ca of A) {
      for (const cb of B) {
        const widths = rowPieceWidths(wo, grid, ca.edge, cb.edge);
        if (!widths.every(w => w.widthOk)) continue;
        if (!ca.capOk || !cb.capOk) continue; // 限高是硬约束（候选构造已滤，双保险）
        const pairCost = ca.costMm2 + cb.costMm2;
        const key = `${ca.edge}|${cb.edge}`;
        if (r === 0) {
          next.set(key, {key, r, a: ca.edge, b: cb.edge, cost: pairCost, shift: 0, parent: null});
          continue;
        }
        let best = null;
        for (const [pkey, p] of states) {
          if (Math.abs(ca.edge - p.a) > K || Math.abs(cb.edge - p.b) > K) continue;
          transitionCount++;
          const shift = p.shift + Math.abs(ca.edge - p.a) + Math.abs(cb.edge - p.b);
          const total = p.cost + pairCost;
          const candidate = {key, r, a: ca.edge, b: cb.edge, cost: total, shift, parent: pkey};
          if (!best || pathLess(candidate, best)) best = candidate;
        }
        if (best) next.set(key, best);
      }
    }
    dpLayers.push(next);
    states = next;
    if (states.size === 0) {
      throw new Error(`第 ${r + 1} 行（行号 ${r}）后无可行切边组合：请放宽刻度区/禁位/弧宽/错格/限高。`);
    }
  }
  let finalKey = null, finalNode = null;
  for (const [key, node] of states) {
    if (!finalNode || pathLess(node, finalNode)) {
      finalKey = key; finalNode = node;
    }
  }
  // 回溯。
  const chosen = new Array(rows);
  let node = finalNode, key = finalKey;
  for (let r = rows - 1; r >= 0; r--) {
    chosen[r] = {a: node.a, b: node.b};
    key = node.parent;
    node = key == null ? null : dpLayers[r - 1]?.get(key) ?? null;
  }
  if (chosen[0]?.a == null) throw new Error('DP 回溯失败。');

  const plan = assemblePlan(wo, surface, chosen, {
    optimalCost: finalNode.cost, dpStates: dpLayers.reduce((n, m) => n + m.size, 0),
    transitionCount, finalShift: finalNode.shift,
  });
  return {plan, analysis: {surface, candidates, validated}};
}

/** 确定性排序键：成本（1e-10 容差内视为同值）→ 累计错格 → 边索引字典序。 */
function pathRank(n) {
  return [Math.round(n.cost * 1e10), n.shift, n.a, n.b];
}
function pathLess(x, y) {
  const rx = pathRank(x), ry = pathRank(y);
  for (let i = 0; i < rx.length; i++) if (rx[i] !== ry[i]) return rx[i] < ry[i];
  return false;
}

/** 按选定边重建完整方案账（每条压带的弧长/成本/限高读数都落账）。 */
export function assemblePlan(wo, surface, chosen, meta = {}) {
  const grid = surface.grid;
  const J1 = wo.joints[0].id, J2 = wo.joints[1].id;
  const rowsOut = [];
  let totalCost = 0;
  const stripLedger = [];
  for (let r = 0; r < grid.rows; r++) {
    const {a, b} = chosen[r];
    const c1 = evaluateEdgeCandidate(surface, r, J1, a);
    const c2 = evaluateEdgeCandidate(surface, r, J2, b);
    const widths = rowPieceWidths(wo, grid, a, b);
    totalCost += c1.costMm2 + c2.costMm2;
    stripLedger.push(c1.minus, c1.plus, c2.minus, c2.plus);
    rowsOut.push({
      r,
      edges: {[J1]: a, [J2]: b},
      joints: {[J1]: c1, [J2]: c2},
      widths,
      pairCostMm2: Number((c1.costMm2 + c2.costMm2).toFixed(6)),
    });
  }
  const pieces = wo.pieceLimits.map(p => {
    const perRow = rowsOut.map(row => {
      const w = row.widths.find(x => x.id === p.id);
      return {r: row.r, fromEdge: w.fromEdge, toEdge: w.toEdge, cells: w.columns, arcMm: w.arcMm};
    });
    return {id: p.id, name: p.name, fromJoint: p.fromJoint, toJoint: p.toJoint, rowCells: perRow};
  });
  const repeatEvents = findRepeatEvents(stripLedger, wo, grid);
  return {
    format: PLAN_FORMAT,
    workOrderId: wo.id,
    workOrderTitle: wo.title,
    grid: {
      columns: grid.columns, rows: grid.rows, baseRadius: grid.baseRadius,
      circumference: Number(grid.circumference.toFixed(9)), arcPitch: Number(grid.arcPitch.toFixed(9)),
      axialPitch: grid.axialPitch, originEdge: grid.originEdge, direction: grid.direction,
      installAngleDeg: grid.installAngleDeg, installCells: Number(grid.installCells.toFixed(6)),
    },
    maxRowShift: wo.maxRowShift,
    press: {...wo.press},
    lighting: wo.lighting,
    rows: rowsOut,
    pieces,
    stripLedger,
    repeatEvents,
    totalCostMm2: Number(totalCost.toFixed(6)),
    multiplicity: '四条压带独立求和；同一弧段被多条压带覆盖时按次数重复计入',
    optimizer: {method: 'layered-dp-exact', optimalCostMm2: Number((meta.optimalCost ?? totalCost).toFixed(6)),
      dpStateVisits: meta.dpStates ?? null, transitions: meta.transitionCount ?? null,
      tieBreak: '成本最小；同成本取累计错格最小，再取边索引字典序', finalAccumulatedShift: meta.finalShift ?? null},
  };
}

/** 找出同一行内多条压带弧区间相互交叠的位置（重复受压事件），按实际覆盖弧长记账。 */
function findRepeatEvents(ledger, wo, grid) {
  const events = [];
  const byRow = new Map();
  for (const s of ledger) {
    if (!byRow.has(s.r)) byRow.set(s.r, []);
    byRow.get(s.r).push(s);
  }
  for (const [r, strips] of byRow) {
    for (let i = 0; i < strips.length; i++) {
      for (let j = i + 1; j < strips.length; j++) {
        const A = strips[i], B = strips[j];
        for (const sa of A.intervals) for (const sb of B.intervals) {
          const ov = intervalOverlapLinear(sa[0], sa[1], sb[0], sb[1]);
          if (ov > 1e-6) {
            events.push({
              row: r,
              strips: [`${A.jointId}${A.side < 0 ? '-' : '+'}@${A.edge}`, `${B.jointId}${B.side < 0 ? '-' : '+'}@${B.edge}`],
              overlapArcMm: Number(ov.toFixed(6)),
              note: '同一弧段被两条压带重复受压，成本中已各计一次',
            });
          }
        }
      }
    }
  }
  return events;
}

function intervalOverlapLinear(a0, a1, b0, b1) {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

/**
 * 小规模工单的全序列枚举求解（独立于 DP，用于校验 DP 的全局最优性与重复计账）。
 * 仅适用于候选组合很少的测试实例。
 */
export function bruteForceSolve(wo, result) {
  const {surface, candidates, validated} = buildAnalysis(wo, result);
  const grid = validated.grid, K = wo.maxRowShift;
  const J1 = wo.joints[0].id, J2 = wo.joints[1].id;
  const seqs = [];
  function rec(r, chosen, cost) {
    if (r === grid.rows) { seqs.push({chosen: chosen.slice(), cost}); return; }
    for (const ca of candidates[r].joints[J1]) {
      for (const cb of candidates[r].joints[J2]) {
        const widths = rowPieceWidths(wo, grid, ca.edge, cb.edge);
        if (!widths.every(w => w.widthOk) || !ca.capOk || !cb.capOk) continue;
        if (r > 0) {
          const pa = chosen[r - 1].a, pb = chosen[r - 1].b;
          if (Math.abs(ca.edge - pa) > K || Math.abs(cb.edge - pb) > K) continue;
        }
        chosen[r] = {a: ca.edge, b: cb.edge};
        rec(r + 1, chosen, cost + ca.costMm2 + cb.costMm2);
      }
    }
  }
  rec(0, [], 0);
  if (!seqs.length) throw new Error('暴力枚举未找到可行方案。');
  seqs.sort((x, y) => x.cost - y.cost);
  const best = seqs[0];
  const plan = assemblePlan(wo, surface, best.chosen, {optimalCost: best.cost});
  return {plan, exhaustiveBestCost: Number(best.cost.toFixed(6)), sequenceCount: seqs.length};
}

// ---------------------------------------------------------------------------
// 独立验收（拒收裁决）
// ---------------------------------------------------------------------------

/** 用实收曲面与工单对方案做独立复核，返回结构化裁决。 */
export function verifyPlan(wo, result, plan, analysis = null) {
  const checks = [];
  const add = (id, label, ok, detail) => checks.push({id, label, ok: Boolean(ok), detail});
  let validated;
  try {
    validated = validateWorkOrder(wo);
    add('workorder', '工单参数完整且两区不交叠', true, `N=${validated.grid.columns}, M=${validated.grid.rows}`);
  } catch (e) {
    return {accepted: false, format: VERDICT_FORMAT, checks: [], errors: [e.message]};
  }
  const grid = validated.grid, N = grid.columns;
  const ana = analysis ?? buildAnalysis(wo, result);
  const errors = [];
  const fail = (id, label, detail) => { add(id, label, false, detail); errors.push(`${id}: ${detail}`); };

  if (!plan || plan.format !== PLAN_FORMAT) return {accepted: false, format: VERDICT_FORMAT, checks: [], errors: ['方案格式不正确。']};

  // 1) 刻度起线/方向/安装角一致。
  const g = plan.grid;
  const scaleOk = g.columns === N && g.rows === grid.rows &&
    nearly(g.arcPitch, grid.arcPitch) && g.direction === grid.direction &&
    nearly(g.installAngleDeg, grid.installAngleDeg) && g.originEdge === grid.originEdge;
  add('scale-frame', '共同刻度起线、方向、安装角与工单一致', scaleOk,
    `起线边 ${g.originEdge}，方向 ${g.direction === 1 ? '正向' : '反向'}，安装角 ${g.installAngleDeg}°`);
  if (!scaleOk) fail('scale-frame', '刻度框架不一致', '方案网格参数与工单不符');

  // 2) 每行边落在本区、非禁位、合法整数。
  let edgeOk = true; const edgeDetails = [];
  for (const row of plan.rows) {
    const banned = validated.forbiddenByRow.get(row.r) ?? new Set();
    for (const j of wo.joints) {
      const e = row.edges[j.id];
      const inZone = Number.isInteger(e) && e >= j.zone.start && e <= j.zone.end;
      const notBanned = !banned.has(e);
      if (!inZone || !notBanned) { edgeOk = false; edgeDetails.push(`r${row.r} ${j.id}=${e} zone=[${j.zone.start},${j.zone.end}] banned=${[...banned].join('/') || '无'}`); }
    }
  }
  add('row-edges', '每行在两区各选一条格边且逐行避开禁位', edgeOk, edgeOk ? '全部行的两条边均在各自刻度区内且非禁位' : edgeDetails.join('；'));
  if (!edgeOk) errors.push('row-edges 存在越区或禁位边');

  // 3) 两片真实弧宽（独立逐列走格，含过零片环绕）。
  let widthOk = true; const widthDetails = [];
  let zeroPiece = null;
  for (const row of plan.rows) {
    const a = row.edges[wo.joints[0].id], b = row.edges[wo.joints[1].id];
    for (const p of wo.pieceLimits) {
      const from = p.fromJoint === wo.joints[0].id ? a : b;
      const to = p.toJoint === wo.joints[0].id ? a : b;
      // 独立实现：逐格步行并累计真实弧长，显式处理过零。
      let cells = 0; const cols = []; let e = from;
      while (e !== to || cells === 0) {
        cols.push(wrapEdge(e, N));
        e = wrapEdge(e + 1, N);
        cells++;
        if (cells > N) throw new Error('弧宽步行超过一周，工单刻度异常。');
      }
      const arc = cells * grid.arcPitch;
      const ok = arc >= p.minArc - 1e-9 && arc <= p.maxArc + 1e-9;
      if (cols.includes(0) && !zeroPiece) zeroPiece = {piece: p.id, row: row.r, from, to, cells, arc: Number(arc.toFixed(3))};
      if (!ok) { widthOk = false; widthDetails.push(`r${row.r} ${p.id}: ${cells}格=${arc.toFixed(2)}mm 超出[${p.minArc},${p.maxArc}]`); }
      // 与方案自报值一致。
      const reported = row.widths.find(w => w.id === p.id);
      if (!reported || reported.cells !== cells || Math.abs(reported.arcMm - arc) > 1e-6) {
        widthOk = false; widthDetails.push(`r${row.r} ${p.id} 方案弧宽与独立步行不符`);
      }
    }
  }
  add('arc-width', '两片逐行真实弧宽均在上下限内（过零片环绕计宽）', widthOk,
    widthOk ? `全部 ${plan.rows.length} 行 × 2 片通过；过零片示例：${JSON.stringify(zeroPiece)}` : widthDetails.join('；'));
  if (!widthOk) errors.push('arc-width 弧宽拒收');

  // 4) 邻行最大错格。
  let shiftOk = true; const shiftDetails = [];
  for (const j of wo.joints) {
    for (let r = 1; r < plan.rows.length; r++) {
      const d = Math.abs(plan.rows[r].edges[j.id] - plan.rows[r - 1].edges[j.id]);
      if (d > wo.maxRowShift) { shiftOk = false; shiftDetails.push(`${j.id} r${r - 1}->r${r}: ${d}>${wo.maxRowShift}`); }
    }
  }
  add('stagger', '邻行最大错格满足工单限值', shiftOk, shiftOk ? `K=${wo.maxRowShift}，两接头逐行相邻差均不超限` : shiftDetails.join('；'));
  if (!shiftOk) errors.push('stagger 错格超限');

  // 5) 压边限高（用实收曲面重算每条压带最大高度）。
  let capOk = true; const capDetails = [];
  for (const row of plan.rows) {
    for (const j of wo.joints) {
      const e = row.edges[j.id];
      const cand = evaluateEdgeCandidate(ana.surface, row.r, j.id, e);
      if (!cand.capOk) { capOk = false; capDetails.push(`r${row.r} ${j.id}@${e} 压带最大高 ${cand.hmaxMm}mm > 限高 ${wo.press.heightLimit}`); }
      // 与方案落账一致。
      const saved = row.joints[j.id];
      if (Math.abs(saved.hmaxMm - cand.hmaxMm) > 1e-6) capOk = false;
    }
  }
  add('press-height', '接头两侧压带受压实料不超工单限高（高度加在底半径上）', capOk,
    capOk ? `全部压带 h_max ≤ ${wo.press.heightLimit}mm（R_外=R0+h）` : capDetails.join('；'));
  if (!capOk) errors.push('press-height 压边限高拒收');

  // 6) 成本独立重算 + 最优性。
  let recomputed = 0;
  for (const s of plan.stripLedger) recomputed += s.costMm2;
  const costLedgerOk = Math.abs(recomputed - plan.totalCostMm2) < 1e-6 * Math.max(1, plan.totalCostMm2);
  let optimalOk = true; let optimalDetail = `DP 最优值 ${plan.optimizer.optimalCostMm2} mm²`;
  try {
    const re = solveHoop(wo, result);
    const diff = Math.abs(re.plan.totalCostMm2 - plan.totalCostMm2);
    if (diff > 1e-6 * Math.max(1, plan.totalCostMm2)) { optimalOk = false; optimalDetail += `；重解 DP=${re.plan.totalCostMm2}，偏差 ${diff}`; }
  } catch (e) { optimalOk = false; optimalDetail += `；重解失败：${e.message}`; }
  add('cost', '压边覆盖量按实际弧长×行距汇总且重复受压重复计', costLedgerOk,
    `方案总成本 ${plan.totalCostMm2} mm²；台账重算 ${Number(recomputed.toFixed(6))}；压带 ${plan.stripLedger.length} 条`);
  add('optimality', '所选全套压边为全局最小（分层 DP 重解一致）', optimalOk, optimalDetail);
  if (!costLedgerOk) errors.push('cost 台账不一致');
  if (!optimalOk) errors.push('optimality 非最优或不可复现');

  // 7) 装回网格审计：每行两片格列无缺格、无重格、并集为全周。
  let gridAuditOk = true; const auditDetails = [];
  for (const row of plan.rows) {
    const sets = [];
    for (const p of wo.pieceLimits) {
      const pr = row.widths.find(w => w.id === p.id);
      sets.push(new Set(pr.columns));
    }
    const [s1, s2] = sets;
    let dup = 0; for (const c of s1) if (s2.has(c)) dup++;
    const union = new Set([...s1, ...s2]);
    const missing = []; for (let c = 0; c < N; c++) if (!union.has(c)) missing.push(c);
    if (dup || missing.length || union.size !== N || s1.size + s2.size !== N) {
      gridAuditOk = false;
      auditDetails.push(`r${row.r}: 重格${dup} 缺格[${missing.join(',') || '无'}] 并集${union.size}/${N}`);
    }
  }
  add('reassembly', '按刻度装回：无缺格、无重格、不错位（每行恰好铺满 N 列）', gridAuditOk,
    gridAuditOk ? `${plan.rows.length} 行装回审计全部通过` : auditDetails.join('；'));
  if (!gridAuditOk) errors.push('reassembly 装回拒收');

  // 8) 实收曲面读数/法线/照明证据存在且法线归一。
  const readings = jointReadings(wo, result, plan);
  let surfaceOk = readings.rows.length === plan.rows.length;
  let normalBad = 0, sampleCount = 0;
  for (const rr of readings.rows) for (const j of Object.values(rr.joints)) {
    for (const side of [j.minusSide, j.plusSide]) {
      sampleCount++;
      const n = side?.normal;
      if (!n || Math.abs(Math.hypot(...n) - 1) > 1e-4) normalBad++;
    }
  }
  if (normalBad) surfaceOk = false;
  add('received-surface', '接头两侧读数、法线与照明取自实收曲面且法线归一', surfaceOk,
    `取得 ${sampleCount} 个接头两侧 probe 读数（${readings.rows.length} 个接头行）；非法线 ${normalBad} 个；照明正反方位平均亮度差 Δ=${readings.lighting.contrast.toFixed(4)}；坡侧光照差 ${readings.lighting.slopeEvidence?.delta ?? 'n/a'}`);
  if (!surfaceOk) errors.push('received-surface 曲面读数异常');

  return {
    accepted: errors.length === 0,
    format: VERDICT_FORMAT,
    workOrderId: wo.id,
    checks, errors,
    cost: {totalMm2: plan.totalCostMm2, ledgerRecomputedMm2: Number(recomputed.toFixed(6)),
      repeatEvents: plan.repeatEvents.length},
    readingsSummary: summarizeReadings(readings),
    lighting: readings.lighting,
    zeroCrossing: zeroPiece,
  };
}

/**
 * 接头两侧从实收曲面读取：
 *  - adjacent：切边相邻格列中心的 probe（距离/高度/法线）；
 *  - peak：该侧压带内最高实料像素处的 probe（压边限高控制点，含真实坡法线与光照值）。
 * 照明正反方位对比与最强坡侧证据全部由实收法线经工坊光照模型计算。
 */
export function jointReadings(wo, result, plan) {
  const grid = resolveScale(wo.scale);
  const W = result.width, H = result.height;
  const light = vector(wo.lighting.azimuth, wo.lighting.elevation);
  const lightOpp = vector((wo.lighting.azimuth + 180) % 360, wo.lighting.elevation);
  const ledgerKey = new Map();
  for (const s of plan.stripLedger) ledgerKey.set(`${s.r}|${s.jointId}|${s.edge}|${s.side}`, s);
  const rows = [];
  const lightingDeltas = [];
  for (const row of plan.rows) {
    const yBand = rowPixelBand(H, grid.rows, row.r);
    const yc = Math.min(H - 1, Math.floor((yBand.y0 + yBand.y1) / 2));
    const entry = {r: row.r, yPixel: yc, joints: {}};
    for (const j of wo.joints) {
      const e = row.edges[j.id];
      const readAt = (x, y) => {
        const p = probe(result, Math.max(0, Math.min(W - 1, x)), Math.max(0, Math.min(H - 1, y)));
        const litA = lighting(p.normal, light);
        const litB = lighting(p.normal, lightOpp);
        return {pixel: [p.x, p.y], distance: round(p.distance, 4), height: round(p.height, 4),
          normal: p.normal.map(v => round(v, 5)), inside: p.inside,
          litAz: round(litA, 4), litOppositeAz: round(litB, 4), litDelta: round(Math.abs(litA - litB), 4)};
      };
      const readAdjacent = (cellU) => {
        const xCoord = edgeToPixelX(grid, W, cellU); // 像素边界坐标
        const x = Math.round(xCoord - 0.5);
        return readAt(x, yc);
      };
      const readPeak = (side) => {
        const strip = ledgerKey.get(`${row.r}|${j.id}|${e}|${side}`);
        if (!strip || strip.hmaxAt?.x < 0) return null;
        const p = readAt(strip.hmaxAt.x, strip.hmaxAt.y);
        p.stripHmaxMm = strip.hmaxMm;
        lightingDeltas.push({row: row.r, joint: j.id, side: side < 0 ? '-' : '+', ...p});
        return p;
      };
      entry.joints[j.id] = {
        edge: e,
        minusSide: readAdjacent(e - 0.5),
        plusSide: readAdjacent(e + 0.5),
        minusPeak: readPeak(-1),
        plusPeak: readPeak(1),
      };
    }
    rows.push(entry);
  }
  const litA = preview(result, wo.lighting.azimuth, wo.lighting.elevation);
  const litB = preview(result, (wo.lighting.azimuth + 180) % 360, wo.lighting.elevation);
  let sumA = 0, sumB = 0, count = 0;
  for (let i = 0; i < result.mask.length; i++) if (result.mask[i]) {
    sumA += litA.data[i * 4]; sumB += litB.data[i * 4]; count++;
  }
  const contrast = count ? Math.abs(sumA / count - sumB / count) : 0;
  // 压带峰值点中光照方位反差最大的一处，作为“照明取实收曲面”的硬证据。
  lightingDeltas.sort((x, y) => y.litDelta - x.litDelta);
  const strongest = lightingDeltas[0] ?? null;
  const slopeEvidence = strongest ? {
    row: strongest.row, joint: strongest.joint, side: strongest.side,
    pixel: strongest.pixel, height: strongest.height, normal: strongest.normal,
    litMinus: strongest.litAz, litPlus: strongest.litOppositeAz, delta: strongest.litDelta,
  } : null;
  return {rows, lighting: {azimuth: wo.lighting.azimuth, elevation: wo.lighting.elevation,
    meanLitAz: round(count ? sumA / count : 0, 3), meanLitOppositeAz: round(count ? sumB / count : 0, 3),
    contrast: round(contrast, 3), slopeEvidence, peakProbeCount: lightingDeltas.length}};
}

function summarizeReadings(readings) {
  let hMin = Infinity, hMax = -Infinity, nBad = 0, count = 0;
  const consider = (side) => {
    if (!side) return;
    count++;
    hMin = Math.min(hMin, side.height); hMax = Math.max(hMax, side.height);
    if (side.normal && Math.abs(Math.hypot(...side.normal) - 1) > 1e-4) nBad++;
  };
  for (const rr of readings.rows) for (const j of Object.values(rr.joints)) {
    consider(j.minusSide); consider(j.plusSide); consider(j.minusPeak); consider(j.plusPeak);
  }
  return {samples: count, heightRangeMm: [round(hMin, 3), round(hMax, 3)], nonUnitNormals: nBad};
}

function round(v, n) { return Number(Number(v).toFixed(n)); }
function nearly(a, b, eps = 1e-8) { return Math.abs(a - b) <= eps; }

// ---------------------------------------------------------------------------
// 产物渲染（纯 RGBA，浏览器与 Node 共用；PNG 编码在 tools/png.js）
// ---------------------------------------------------------------------------

function cellOwnerMap(wo, plan) {
  const N = plan.grid.columns, M = plan.grid.rows;
  // owner[r][u] = pieceId（按刻度格坐标的格列）。
  const owner = Array.from({length: M}, () => new Array(N).fill(null));
  for (const pr of plan.pieces) {
    for (const row of pr.rowCells) {
      for (const c of row.cells) owner[row.r][c] = pr.id;
    }
  }
  return owner;
}

/** 渲染某一片在实收贴图分辨率上的独立切边图（非本片格列透明）。kind: height|normal|lit */
export function renderPieceRGBA(wo, result, plan, pieceId, kind = 'lit') {
  const W = result.width, H = result.height;
  const out = {width: W, height: H, data: new Uint8ClampedArray(W * H * 4)};
  const owner = cellOwnerMap(wo, plan);
  const grid = resolveScale(wo.scale);
  const lit = kind === 'lit' ? preview(result, wo.lighting.azimuth, wo.lighting.elevation) : null;
  const src = kind === 'height' ? result.heightMap : kind === 'normal' ? result.normalMap : lit;
  for (let y = 0; y < H; y++) {
    const r = Math.min(grid.rows - 1, Math.floor((y * grid.rows) / H));
    for (let x = 0; x < W; x++) {
      const t = ((x + 0.5) / W) * grid.columns;
      const u = textureToScaleU(grid, t);
      const c = Math.floor(u) % grid.columns;
      if (owner[r][c] !== pieceId) continue;
      const i = (y * W + x) * 4;
      if (kind === 'lit' && !result.mask[y * W + x]) continue;
      out.data[i] = src.data[i]; out.data[i + 1] = src.data[i + 1]; out.data[i + 2] = src.data[i + 2];
      out.data[i + 3] = kind === 'normal' || kind === 'height' ? (result.mask[y * W + x] ? 255 : 0) : 255;
    }
  }
  return out;
}

const JOINT_COLORS = {J1: [86, 224, 255], J2: [255, 110, 214]};

function blendPixel(data, i, [r, g, b], alpha) {
  const a = alpha;
  data[i] = Math.round(data[i] * (1 - a) + r * a);
  data[i + 1] = Math.round(data[i + 1] * (1 - a) + g * a);
  data[i + 2] = Math.round(data[i + 2] * (1 - a) + b * a);
  data[i + 3] = 255;
}

/** 在斜光校样图上叠加选定切边（按行错格折线）与四条压带足迹。 */
export function renderOverlayRGBA(wo, result, plan) {
  const grid = resolveScale(wo.scale);
  const W = result.width, H = result.height;
  const lit = preview(result, wo.lighting.azimuth, wo.lighting.elevation);
  const out = {width: W, height: H, data: new Uint8ClampedArray(lit.data)};
  // 压带足迹（淡黄半透明）。
  for (const s of plan.stripLedger) {
    const band = rowPixelBand(H, grid.rows, s.r);
    for (const [a, b] of s.intervals) {
      // 刻度弧 mm -> 刻度格 u -> 纹理像素 x 坐标范围（用中心映射近似逐列）。
      const uA = a / grid.arcPitch, uB = b / grid.arcPitch;
      const xA = edgeToPixelX(grid, W, uA), xB = edgeToPixelX(grid, W, uB);
      const x0 = Math.max(0, Math.floor(Math.min(xA, xB) - 1));
      const x1 = Math.min(W - 1, Math.ceil(Math.max(xA, xB) + 1));
      for (let y = band.y0; y < band.y1; y++) for (let x = x0; x <= x1; x++) {
        blendPixel(out.data, (y * W + x) * 4, [255, 214, 92], 0.16);
      }
    }
  }
  // 切边折线（每一行带内画在选定格边映射的像素列）。
  for (const row of plan.rows) {
    const band = rowPixelBand(H, grid.rows, row.r);
    for (const j of wo.joints) {
      const e = row.edges[j.id];
      const xCoord = edgeToPixelX(grid, W, e);
      const x = Math.max(0, Math.min(W - 1, Math.round(xCoord - 0.5)));
      const color = JOINT_COLORS[j.id] ?? [255, 255, 255];
      for (let y = band.y0; y < band.y1; y++) {
        for (const dx of [0, 1]) {
          const xx = x + dx;
          if (xx < W) blendPixel(out.data, (y * W + xx) * 4, color, 0.9);
        }
      }
    }
  }
  return out;
}

/** 网格布局图：N×M 格，每格按片归属上色并以灰度深浅表示实收高度，含刻度线。 */
export function renderGridLayoutRGBA(wo, result, plan, cell = 12) {
  const N = plan.grid.columns, M = plan.grid.rows;
  const W = N * cell, H = M * cell + 18;
  const out = {width: W, height: H, data: new Uint8ClampedArray(W * H * 4)};
  const owner = cellOwnerMap(wo, plan);
  const pieceColor = {P1: [96, 165, 250], P2: [251, 146, 60]};
  const grid = resolveScale(wo.scale);
  // 每格代表高度取该刻度格中心映射回实收光栅后的像素烘焙高度（含安装角/方向）。
  for (let r = 0; r < M; r++) for (let u = 0; u < N; u++) {
    const pc = owner[r][u];
    const [cr, cg, cb] = pieceColor[pc] ?? [80, 80, 80];
    const xCoord = edgeToPixelX(grid, result.width, u + 0.5);
    const px = Math.max(0, Math.min(result.width - 1, Math.round(xCoord - 0.5)));
    const py = Math.min(result.height - 1, Math.floor((r + 0.5) / M * result.height));
    const h = result.heights[py * result.width + px] / wo.bake.depth;
    const shade = 0.45 + 0.55 * Math.max(0, Math.min(1, h));
    for (let y = 18 + r * cell; y < 18 + (r + 1) * cell; y++) {
      for (let x = u * cell; x < (u + 1) * cell; x++) {
        const i = (y * W + x) * 4;
        const border = x === u * cell || y === 18 + r * cell;
        out.data[i] = border ? 20 : Math.round(cr * shade);
        out.data[i + 1] = border ? 20 : Math.round(cg * shade);
        out.data[i + 2] = border ? 20 : Math.round(cb * shade);
        out.data[i + 3] = 255;
      }
    }
  }
  // 顶部刻度：每 6 格画长tick。
  for (let u = 0; u <= N; u++) {
    const long = u % 6 === 0;
    for (let y = 0; y < (long ? 14 : 8); y++) {
      const x = Math.min(W - 1, u * cell);
      const i = (y * W + x) * 4;
      out.data[i] = 240; out.data[i + 1] = 220; out.data[i + 2] = 180; out.data[i + 3] = 255;
    }
  }
  return out;
}

/** 生成可审阅的 SVG 切分图（含刻度标签、分区、切边折线、压带）。 */
export function renderPlanSvg(wo, plan) {
  const N = plan.grid.columns, M = plan.grid.rows;
  const cell = 16, top = 34, left = 46;
  const W = left + N * cell + 20, H = top + M * cell + 40;
  const owner = cellOwnerMap(wo, plan);
  const colors = {P1: '#5b9dff', P2: '#ff9d4d'};
  const jointColor = {J1: '#36e0ff', J2: '#ff6ed6'};
  const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="system-ui,sans-serif">`,
    `<rect width="${W}" height="${H}" fill="#211d1f"/>`,
    `<text x="8" y="18" fill="#f3d9b8" font-size="14">${esc(wo.id)} · ${esc(wo.title)}（刻度 ${N} 列 × ${M} 行，dx=${plan.grid.arcPitch.toFixed(3)}mm，dy=${plan.grid.axialPitch}mm）</text>`];
  // 刻度标签。
  for (let u = 0; u <= N; u++) {
    if (u % 2 === 0) parts.push(`<text x="${left + u * cell - 4}" y="28" fill="#d8c3a5" font-size="9">${u % N}</text>`);
  }
  // 刻度区背景。
  for (const j of wo.joints) {
    const x0 = left + j.zone.start * cell, x1 = left + (j.zone.end + 1) * cell;
    parts.push(`<rect x="${x0}" y="${top}" width="${x1 - x0}" height="${M * cell}" fill="${jointColor[j.id]}" opacity="0.10"/>`);
    parts.push(`<text x="${x0 + 2}" y="${top + 12}" fill="${jointColor[j.id]}" font-size="10">${esc(j.id)} 刻度区 ${j.zone.start}–${j.zone.end}</text>`);
  }
  // 格列归属。
  for (let r = 0; r < M; r++) for (let u = 0; u < N; u++) {
    const pc = owner[r][u];
    parts.push(`<rect x="${left + u * cell}" y="${top + r * cell}" width="${cell - 0.6}" height="${cell - 0.6}" fill="${colors[pc]}" opacity="0.55"/>`);
  }
  // 压带足迹（每行四条）。
  for (const s of plan.stripLedger) {
    for (const [a, b] of s.intervals) {
      const x = left + (a / plan.grid.arcPitch) * cell;
      const w = ((b - a) / plan.grid.arcPitch) * cell;
      parts.push(`<rect x="${x}" y="${top + s.r * cell}" width="${w}" height="${cell}" fill="#ffd65c" opacity="0.18"/>`);
    }
  }
  // 切边折线。
  for (const j of wo.joints) {
    let d = '';
    plan.rows.forEach((row, idx) => {
      const x = left + row.edges[j.id] * cell + cell / 2;
      const y = top + row.r * cell + cell / 2;
      d += `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)} `;
    });
    parts.push(`<path d="${d}" fill="none" stroke="${jointColor[j.id]}" stroke-width="2.4"/>`);
    plan.rows.forEach(row => {
      const x = left + row.edges[j.id] * cell + cell / 2;
      const y = top + row.r * cell + cell / 2;
      parts.push(`<circle cx="${x}" cy="${y}" r="2.2" fill="${jointColor[j.id]}"/>`);
    });
  }
  // 行号。
  for (let r = 0; r < M; r += 2) parts.push(`<text x="${left - 6}" y="${top + r * cell + 11}" fill="#d8c3a5" font-size="9" text-anchor="end">r${r}</text>`);
  parts.push(`<rect x="${left}" y="${top}" width="${N * cell}" height="${M * cell}" fill="none" stroke="#8a6f57"/>`);
  parts.push(`<text x="${left}" y="${H - 12}" fill="#d8c3a5" font-size="11">蓝=套箍甲 P1（J1→J2）；橙=套箍乙 P2（J2→J1，过零片）；青/品红折线为逐行选定切边；黄带为接头两侧压边（P=${plan.press.arcLength}mm）。</text>`);
  parts.push('</svg>');
  return parts.join('\n');
}

/** 生成中文工单裁决报告（Markdown）。readings 可由 jointReadings 提供。 */
export function renderReportMarkdown(wo, plan, verdict, readings = null) {
  const g = plan.grid;
  const L = [];
  L.push(`# 套箍切分工单裁决报告`);
  L.push('');
  L.push(`- 工单：**${wo.id}** ${wo.title ?? ''}`);
  L.push(`- 裁决：**${verdict.accepted ? '✅ 接收（全部验收项通过）' : '❌ 拒收（存在未通过项）'}**`);
  L.push(`- 刻度：${g.columns} 列 × ${g.rows} 行；底半径 R0=${g.baseRadius} mm；底圆弧长 dx=${g.arcPitch.toFixed(6)} mm/格；轴向行距 dy=${g.axialPitch} mm；整周 C=${g.circumference.toFixed(3)} mm`);
  L.push(`- 共同起线：格边 ${g.originEdge}；方向：${g.direction === 1 ? '格边索引递增（+）' : '格边索引递减（−）'}；安装角：${g.installAngleDeg}°（=${g.installCells.toFixed(2)} 格偏移，全流程保留，接头不改变纹样方位）`);
  L.push(`- 烘焙保留：阈值 ${wo.bake.threshold}、坡宽 ${wo.bake.width} px、厚度 ${wo.bake.depth} mm、坡形 ${wo.bake.shape === 'soft' ? '圆滑 smoothstep' : '线性 straight'}`);
  L.push(`- 压边：每接头两侧各压 P=${plan.press.arcLength} mm 弧长；受压实料限高 H≤${plan.press.heightLimit} mm（高度加在底半径上，外半径 R0+h）`);
  L.push(`- 邻行最大错格 K=${plan.maxRowShift}；两接头刻度区：${wo.joints.map(j => `${j.id}=[${j.zone.start},${j.zone.end}]`).join('，')}（互不交叠）`);
  L.push('');
  L.push('## 一、验收项');
  L.push('');
  L.push('| 检查 | 结果 | 明细 |');
  L.push('| --- | --- | --- |');
  for (const c of verdict.checks) L.push(`| ${c.label} | ${c.ok ? '通过' : '**拒收**'} | ${String(c.detail).replace(/\|/g, '／')} |`);
  L.push('');
  L.push('## 二、逐行选定格边与真实弧宽');
  L.push('');
  L.push('| 行 r | J1 边 | J2 边 | P1 格数/弧宽(mm) | P2 格数/弧宽(mm，过零) | 行压边成本(mm²) | 压带最大高(mm) |');
  L.push('| --- | --- | --- | --- | --- | --- | --- |');
  for (const row of plan.rows) {
    const w1 = row.widths.find(w => w.id === 'P1');
    const w2 = row.widths.find(w => w.id === 'P2');
    const hmax = Math.max(row.joints.J1.hmaxMm, row.joints.J2.hmaxMm);
    L.push(`| ${row.r} | ${row.edges.J1} | ${row.edges.J2} | ${w1.cells} / ${w1.arcMm.toFixed(2)}${w1.crossesOrigin ? '（过零）' : ''} | ${w2.cells} / ${w2.arcMm.toFixed(2)}${w2.crossesOrigin ? '（过零片）' : ''} | ${row.pairCostMm2.toFixed(2)} | ${hmax.toFixed(3)} |`);
  }
  L.push('');
  L.push(`- **全套压边覆盖浮雕总量（目标值）：${plan.totalCostMm2} mm²**（按每条压带实际覆盖弧长 × 行距 ${g.axialPitch} mm 求和；共 ${plan.stripLedger.length} 条压带）。`);
  L.push(`- DP 全局最优值：${plan.optimizer.optimalCostMm2} mm²（状态访问 ${plan.optimizer.dpStateVisits}，转移 ${plan.optimizer.transitions}；${plan.optimizer.method}）。`);
  L.push(`- 重复受压事件：${plan.repeatEvents.length} 处${plan.repeatEvents.length ? '：' : '（本方案四条压带弧区间无交叠；计账仍按四条独立求和，规则在小例枚举校验中验证）'}`);
  for (const e of plan.repeatEvents.slice(0, 20)) L.push(`  - 行 ${e.row}：${e.strips.join(' 与 ')} 交叠 ${e.overlapArcMm} mm，重复计一次`);
  L.push('');
  L.push('## 三、实收曲面读数（接头两侧 probe）与照明/法线');
  L.push('');
  if (verdict.readingsSummary) {
    L.push(`- 接头两侧读数样本 ${verdict.readingsSummary.samples} 个；高度区间 ${verdict.readingsSummary.heightRangeMm[0]}..${verdict.readingsSummary.heightRangeMm[1]} mm；非单位法线 ${verdict.readingsSummary.nonUnitNormals} 个。`);
  }
  if (readings) {
    const li = readings.lighting;
    const se = li.slopeEvidence;
    L.push(`- 照明取实收法线：方位 ${li.azimuth}°/仰角 ${li.elevation}° 时覆盖区平均亮度 ${li.meanLitAz}，反向方位 ${li.meanLitOppositeAz}，Δ=${li.contrast}；压带峰值点中最强坡向光照反差：${se ? `行${se.row} ${se.joint}${se.side} 像素(${se.pixel[0]},${se.pixel[1]}) 高${se.height}mm 法线[${se.normal.join(',')}]，两方位光照 ${se.litMinus} vs ${se.litPlus}，Δ=${se.delta}` : '无'}（共 ${li.peakProbeCount} 个压带峰值 probe）。`);
    L.push('');
    L.push('| 行 | 接头 | 侧 | 相邻读数像素 | 距离 | 高度 | 相邻法线 (x,y,z) | 压带峰值高度/法线 | 峰值光照Δ |');
    L.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    const showRows = new Set([0, Math.floor(plan.rows.length / 2), plan.rows.length - 1]);
    for (const rr of readings.rows) {
      if (!showRows.has(rr.r)) continue;
      for (const j of wo.joints) {
        const jr = rr.joints[j.id];
        for (const [side, lab, peak] of [['minusSide', '切边−侧', 'minusPeak'], ['plusSide', '切边+侧', 'plusPeak']]) {
          const p = jr[side], pk = jr[peak];
          L.push(`| ${rr.r} | ${j.id}@${jr.edge} | ${lab} | (${p.pixel[0]},${p.pixel[1]}) | ${p.distance} | ${p.height} | ${p.normal.join(', ')} | ${pk ? `${pk.height}mm [${pk.normal.join(',')}] @(${pk.pixel[0]},${pk.pixel[1]})` : '—'} | ${pk ? pk.litDelta : '—'} |`);
        }
      }
    }
  }
  L.push('');
  L.push('## 四、两片独立开验与装回');
  L.push('');
  for (const p of plan.pieces) {
    const allCells = new Set();
    for (const row of p.rowCells) for (const c of row.cells) allCells.add(c);
    L.push(`- ${p.id} ${p.name}（${p.fromJoint}→${p.toJoint}）：${p.rowCells.length} 行切边清单，覆盖刻度列 ${allCells.size} 个；每行格边/格列见 plan.json 的 pieces 清单，可独立按刻度开验切边。`);
  }
  L.push('- 装回审计：每行两片格列互不相交且并集恰为 0..N−1 全列（无缺格、无重格）；所有切边均为工单刻度区内的整数格边（无错位）。两片按共同刻度装回后纹样方位与原圆周浮雕一致。');
  L.push('');
  L.push('## 五、产物清单');
  L.push('');
  L.push('`workorder.json` 工单；`plan.json` 全套选边与压边账；`hoop-verdict.json` 机器裁决；`cut-plan.svg`/`cut-plan-overlay.png` 切边与压带叠加；`surface-*.png` 实收烘焙高度/法线/斜光；`hoop-A-*.png`、`hoop-B-*.png` 两片独立切边图；`grid-layout.png` 归属网格图。');
  L.push('');
  return L.join('\n');
}
