// 几何与可达性：合法刀心图、不计步数的最低可达料面、区域分类、按毫米格距的法线
import { placement, geometricPlacement, cellXY } from './schema.js';

const EPS = 1e-9;

export function volumeOf(C, height) {
  let v = 0;
  for (let c = 0; c < C.W * C.H; c++) {
    const reduce = C.blank[c] - height[c];
    if (reduce > EPS) v += C.cellArea * reduce;
  }
  return v;
}

// 把一趟路径（刀心格序列）在第 l 层的切削效果施加到 height（就地 min）。
// 返回本次新被足迹覆盖的格子集合（去重）。
export function applyTrip(C, height, l, path) {
  const covered = new Set();
  for (const p of path) {
    const r = placement(C, p, l);
    if (!r.ok) throw new Error(`内部错误：路径刀位 ${cellXY(p, C.W)} 在层 ${l} 不合法（${r.reason}）`);
    const z = C.layers[l].z;
    for (const c of r.cells) {
      covered.add(c);
      if (z < height[c]) height[c] = z;
    }
  }
  return covered;
}

// 每层的合法刀心图 G_l 与入口连通分量
export function buildGraphs(C) {
  const N = C.W * C.H;
  const graphs = [];
  for (let l = 0; l < C.layers.length; l++) {
    const legal = new Uint8Array(N);
    const placeCache = new Map();
    for (let p = 0; p < N; p++) {
      const r = placement(C, p, l);
      if (r.ok) { legal[p] = 1; placeCache.set(p, r.cells); }
    }
    const adj = new Array(N);
    const dist = new Array(N).fill(Infinity);
    const e = C.entry[l];
    if (legal[e]) {
      dist[e] = 0;
      const q = [e];
      for (let qi = 0; qi < q.length; qi++) {
        const p = q[qi];
        const [x, y] = cellXY(p, C.W);
        const nb = [];
        const cand = [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]];
        for (const [nx, ny] of cand) {
          if (nx < 0 || ny < 0 || nx >= C.W || ny >= C.H) continue;
          const np = ny * C.W + nx;
          if (!legal[np]) continue;
          nb.push(np);
          if (dist[np] === Infinity) { dist[np] = dist[p] + 1; q.push(np); }
        }
        adj[p] = nb;
      }
    }
    // 补齐所有合法点的邻接（含不在入口分量内的点，供求解器枚举）
    for (let p = 0; p < N; p++) {
      if (!legal[p]) { adj[p] = []; continue; }
      if (adj[p]) continue;
      const [x, y] = cellXY(p, C.W);
      adj[p] = [];
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (nx < 0 || ny < 0 || nx >= C.W || ny >= C.H) continue;
        const np = ny * C.W + nx;
        if (legal[np]) adj[p].push(np);
      }
    }
    const component = new Set();
    for (let p = 0; p < N; p++) if (dist[p] !== Infinity) component.add(p);
    graphs.push({ legal, adj, dist, component, placeCache });
  }
  return graphs;
}

// 几何可贴合性：是否存在任意合法（界内、不压夹）刀心使该格落入足迹
export function buildFit(C) {
  const fit = new Uint8Array(C.W * C.H);
  for (let p = 0; p < C.W * C.H; p++) {
    const r = geometricPlacement(C, p);
    if (r.ok) for (const c of r.cells) fit[c] = 1;
  }
  return fit;
}

// 不计步数时的最低可达料面 R[c]：
// 每层入口分量内任意刀心的足迹都可由一条往返遍历全覆盖（步数不限），
// 故 R[c] = min(blank[c], 所有能覆盖 c 的可达层 z_l)。
export function reachableEnvelope(C, graphs) {
  const N = C.W * C.H;
  const reachZ = new Array(N).fill(Infinity); // 最深可达切层 z
  const reachLayers = Array.from({ length: N }, () => []);
  for (let l = 0; l < C.layers.length; l++) {
    const g = graphs[l];
    for (const p of g.component) {
      const cells = g.placeCache.get(p);
      for (const c of cells) {
        const z = C.layers[l].z;
        if (z < reachZ[c]) reachZ[c] = z;
        if (!reachLayers[c].includes(l)) reachLayers[c].push(l);
      }
    }
  }
  const reachH = new Float64Array(N);
  for (let c = 0; c < N; c++) {
    reachH[c] = Number.isFinite(reachZ[c]) ? Math.min(C.blank[c], reachZ[c]) : Infinity;
  }
  return { reachH, reachZ, reachLayers };
}

export const REGION = {
  CLAMPED: 'clamped',               // 受夹
  NOFIT: 'nofit',                   // 放不下
  UNREACHABLE: 'unreachable',       // 送不到
  PLANNED_GAP: 'reachable-unplanned', // 可达但未列入计划（预算内未做到可达底）
  PLANNED: 'planned',               // 计划已达到不计步可达底
  HOLE: 'hole',                     // 目标孔（透明）
};

export const REGION_LABEL_ZH = {
  clamped: '受夹',
  nofit: '放不下',
  unreachable: '送不到',
  'reachable-unplanned': '可达但未列入计划',
  planned: '已列入计划',
  hole: '孔（透明）',
};

// 逐格区域判定（主标签按优先级；同时给 tags 与差值）
export function classifyRegions(C, planH, reach, fit) {
  const { reachH } = reach;
  const rows = [];
  const counts = {};
  for (let c = 0; c < C.W * C.H; c++) {
    const [x, y] = cellXY(c, C.W);
    const isClamp = Boolean(C.clamps[c]);
    const isHole = C.target[c] === null || C.target[c] === undefined;
    let label;
    const tags = [];
    if (isClamp) { label = REGION.CLAMPED; tags.push('夹具占格，任何足迹不得覆盖'); }
    else if (!fit[c]) { label = REGION.NOFIT; tags.push('刀头足迹在界内且不压夹的前提下无法覆盖该格'); }
    else if (!Number.isFinite(reachH[c])) { label = REGION.UNREACHABLE; tags.push('各层入口连通分量均无合法刀位可覆盖'); }
    else if (isHole) {
      label = REGION.HOLE;
      if (C.blank[c] <= EPS) tags.push('无料孔：可过刀，不计去料');
      else tags.push(`目标孔：工单要求留透明；本计划实际料高 ${fmt(planH[c])} mm（孔周高层目标料限制了深层下切）`);
    }
    else if (planH[c] > reachH[c] + 1e-6) {
      label = REGION.PLANNED_GAP;
      tags.push(`计划料高 ${fmt(planH[c])} 高于不计步可达底 ${fmt(reachH[c])}，差额 ${fmt(planH[c] - reachH[c])} mm 未在预算内切到`);
    } else { label = REGION.PLANNED; tags.push('计划已达到不计步最低可达料面'); }
    if (isHole && label !== REGION.CLAMPED && C.blank[c] <= EPS) tags.push('法线图该格留透明');
    counts[label] = (counts[label] ?? 0) + 1;
    rows.push({ c, x, y, target: C.target[c], blank: C.blank[c], plan: planH[c], reach: reachH[c], label, tags });
  }
  return { cells: rows, counts };
}

export function fmt(v, d = 3) {
  if (v === Infinity) return '∞';
  if (v === null || v === undefined) return '—';
  const r = Math.round(v * 10 ** d) / 10 ** d;
  return Object.is(r, -0) ? '0' : String(r);
}

// 按实切面高度场、用横纵毫米格距取原相邻格差求法线。
// 约定物理坐标 +X 向右、+Y 向上（数组行 y 向下，故取差时对行索引取负方向梯度）。
// 孔/无实面格输出 null（透明）。
export function surfaceNormals(C, height, { transparent } = {}) {
  const { W, H, dx, dy } = C;
  const alpha = transparent ?? ((c) => C.target[c] === null || C.target[c] === undefined || height[c] <= EPS);
  const out = new Array(W * H);
  const h = (x, y) => height[y * W + x];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const c = y * W + x;
      if (alpha(c)) { out[c] = null; continue; }
      // 横坡 dz/dx（mm/mm），边界用单侧原相邻格
      let gx;
      if (x === 0) gx = (h(1, y) - h(0, y)) / dx;
      else if (x === W - 1) gx = (h(W - 1, y) - h(W - 2, y)) / dx;
      else gx = (h(x + 1, y) - h(x - 1, y)) / (2 * dx);
      // 纵坡：数组行号增大对应物理 +Y 向下？本工单 y 行序即物理 +Y 朝上的剖面编号，
      // 这里统一把 y 索引视为物理 +Y 方向；若数据按图像行向下存储，报告渲染时翻转 SVG y。
      let gy;
      if (y === 0) gy = (h(x, 1) - h(x, 0)) / dy;
      else if (y === H - 1) gy = (h(x, H - 1) - h(x, H - 2)) / dy;
      else gy = (h(x, y + 1) - h(x, y - 1)) / (2 * dy);
      // 朝上法线 n = normalize(-gx, -gy, 1)；把 -0 规范成 0，便于序列化与比对
      const clean = v => (Object.is(v, -0) ? 0 : v);
      const nx = clean(-gx), ny = clean(-gy), nz = 1;
      const len = Math.hypot(nx, ny, nz);
      out[c] = [clean(nx / len), clean(ny / len), nz / len];
    }
  }
  return out;
}

// 剖面取线：自动选穿过纹样中心附近且信息量最大的行/列（也可显式指定）
export function selectSections(C) {
  const sections = [];
  // 横向剖面：选目标高度方差最大的行（能穿过起伏与孔）
  let bestY = Math.floor(C.H / 2), bestScore = -1;
  for (let y = 0; y < C.H; y++) {
    const vals = [];
    for (let x = 0; x < C.W; x++) { const t = C.target[y * C.W + x]; if (t !== null) vals.push(t); }
    if (vals.length < 2) continue;
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const varr = vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length;
    const holes = [...Array(C.W).keys()].filter(x => C.target[y * C.W + x] === null).length;
    const score = varr + holes * 10;
    if (score > bestScore) { bestScore = score; bestY = y; }
  }
  sections.push({ id: 'row', kind: 'horizontal', fixed: bestY, axis: 'x', label: `横剖面 y=${bestY}（沿 X，横格距 ${C.dx} mm）` });
  let bestX = Math.floor(C.W / 2); bestScore = -1;
  for (let x = 0; x < C.W; x++) {
    const vals = [];
    for (let y = 0; y < C.H; y++) { const t = C.target[y * C.W + x]; if (t !== null) vals.push(t); }
    if (vals.length < 2) continue;
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const varr = vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length;
    const holes = [...Array(C.H).keys()].filter(y => C.target[y * C.W + x] === null).length;
    const score = varr + holes * 10;
    if (score > bestScore) { bestScore = score; bestX = x; }
  }
  sections.push({ id: 'col', kind: 'vertical', fixed: bestX, axis: 'y', label: `纵剖面 x=${bestX}（沿 Y，纵格距 ${C.dy} mm）` });
  return sections;
}

export function sectionProfile(C, sec, heightOrSurface) {
  const pts = [];
  if (sec.kind === 'horizontal') {
    const y = sec.fixed;
    for (let x = 0; x < C.W; x++) {
      const c = y * C.W + x;
      pts.push({ i: x, c, x, y, h: heightOrSurface(c), region: null });
    }
  } else {
    const x = sec.fixed;
    for (let y = 0; y < C.H; y++) {
      const c = y * C.W + x;
      pts.push({ i: y, c, x, y, h: heightOrSurface(c), region: null });
    }
  }
  return pts;
}
