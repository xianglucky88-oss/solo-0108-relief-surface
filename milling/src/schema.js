// 铣削工单 schema 与归一化
import { readFileSync } from 'node:fs';

// 坐标约定：x = 横（列，0..W-1，向右），y = 纵（行，0..H-1，数组行序；
// 剖面/法线按 +Y 朝上 的物理约定换算）。Z 为料高（mm，向上），与料坯/目标/切层同一坐标系。
// 切层 z 为该层刀底所到的绝对料高；切层清单按 z 从高到低给出（先浅后深）。

export const FORMAT_WO = 'relief-milling-workorder/1';
export const FORMAT_LOG = 'relief-machine-log/1';

const eps = 1e-9;

export function fail(message) {
  const e = new Error(`工单非法：${message}`);
  e.code = 'BAD_WORKORDER';
  throw e;
}

function num(v, name, { min = -Infinity, max = Infinity, integer = false } = {}) {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(`${name} 必须是有限数值，收到 ${JSON.stringify(v)}`);
  if (v < min || v > max) fail(`${name}=${v} 超出允许范围 [${min}, ${max}]`);
  if (integer && !Number.isInteger(v)) fail(`${name} 必须是整数，收到 ${v}`);
  return v;
}

// 刀头占格：支持 [[dx,dy],...] 偏移表（含刀心 [0,0] 亦可），
// 或 {shape:'square'|'plus'|'disk', radius:r}。
export function parseTool(raw) {
  if (!raw) fail('缺少刀头占格 tool');
  let offsets = null;
  if (Array.isArray(raw.cells) || Array.isArray(raw)) {
    const list = Array.isArray(raw) ? raw : raw.cells;
    if (!Array.isArray(list) || list.length === 0) fail('刀头占格不能为空');
    offsets = list.map((p, i) => {
      if (!Array.isArray(p) || p.length < 2) fail(`刀头占格第 ${i} 项必须是 [dx,dy]`);
      const [ox, oy] = p;
      if (!Number.isInteger(ox) || !Number.isInteger(oy)) fail(`刀头偏移 [${p}] 必须是整数格`);
      return [ox, oy];
    });
  } else if (raw.shape) {
    const r = num(raw.radius ?? 1, 'tool.radius', { min: 0, max: 12, integer: true });
    offsets = [];
    for (let oy = -r; oy <= r; oy++) for (let ox = -r; ox <= r; ox++) {
      if (raw.shape === 'square') offsets.push([ox, oy]);
      else if (raw.shape === 'plus') { if (ox === 0 || oy === 0) offsets.push([ox, oy]); }
      else if (raw.shape === 'disk') { if (ox * ox + oy * oy <= r * r + eps) offsets.push([ox, oy]); }
      else fail(`未知刀形 ${raw.shape}`);
    }
  } else fail('刀头占格需提供 cells 偏移表或 shape/radius');
  if (!offsets.some(([ox, oy]) => ox === 0 && oy === 0)) offsets.push([0, 0]);
  // 去重
  const seen = new Set();
  offsets = offsets.filter(([ox, oy]) => {
    const k = `${ox},${oy}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return offsets;
}

function grid2d(raw, W, H, name, { allowNull = false, default: dflt = 0 } = {}) {
  if (typeof raw === 'number') return new Array(W * H).fill(raw);
  if (!Array.isArray(raw)) fail(`${name} 必须是二维数组或统一数值`);
  if (raw.length !== H) fail(`${name} 行数 ${raw.length} 与 grid.height=${H} 不一致`);
  const out = new Array(W * H);
  for (let y = 0; y < H; y++) {
    const row = raw[y];
    if (!Array.isArray(row) || row.length !== W) fail(`${name} 第 ${y} 行长度应为 ${W}`);
    for (let x = 0; x < W; x++) {
      const v = row[x];
      if (v === null || v === undefined) {
        if (allowNull) out[y * W + x] = null;
        else out[y * W + x] = dflt;
      } else {
        if (typeof v !== 'number' || !Number.isFinite(v)) fail(`${name}[${y}][${x}] 必须是数值或 null`);
        out[y * W + x] = v;
      }
    }
  }
  return out;
}

export function normalizeWorkOrder(input) {
  if (!input || typeof input !== 'object') fail('工单必须是 JSON 对象');
  const g = input.grid ?? input;
  const W = num(g.width ?? g.W ?? input.width, 'grid.width', { min: 2, max: 512, integer: true });
  const H = num(g.height ?? g.H ?? input.height, 'grid.height', { min: 2, max: 512, integer: true });
  const dx = num(g.stepX ?? g.dx ?? g.pitchX ?? g.mmX ?? input.stepX, '横格距 stepX', { min: 1e-6, max: 1e4 });
  const dy = num(g.stepY ?? g.dy ?? g.pitchY ?? g.mmY ?? input.stepY, '纵格距 stepY', { min: 1e-6, max: 1e4 });

  // 料坯：统一高度或逐格料高；0 表示该格无料（无料孔）
  const stockRaw = input.stock ?? input.blank ?? input.stockHeight ?? input.blankHeight ?? 0;
  const blank = grid2d(stockRaw && typeof stockRaw === 'object' && !Array.isArray(stockRaw) && stockRaw.cells
    ? stockRaw.cells : stockRaw, W, H, '料坯 stock', { default: 0 });
  for (let i = 0; i < blank.length; i++) if (blank[i] < 0) fail(`料坯高度第 ${i} 格为负`);

  // 目标实面：逐格目标料高；null = 孔（透明，无目标料）
  const targetRaw = input.target ?? input.targetSurface ?? input.goal ?? null;
  if (targetRaw == null) fail('缺少目标实面 target');
  const target = grid2d(targetRaw && typeof targetRaw === 'object' && !Array.isArray(targetRaw) && targetRaw.cells
    ? targetRaw.cells : targetRaw, W, H, '目标实面 target', { allowNull: true });

  // 切层清单：[{id,z}] 或 [z,...]；顺序必须从高到低（允许相等？切层应严格递减）
  const layersRaw = input.layers ?? input.cutLayers ?? input.levels;
  if (!Array.isArray(layersRaw) || layersRaw.length === 0) fail('缺少切层清单 layers');
  const layers = layersRaw.map((l, i) => {
    if (typeof l === 'number') return { id: `L${i + 1}`, z: l };
    if (!l || typeof l !== 'object') fail(`第 ${i + 1} 个切层格式非法`);
    const z = num(l.z ?? l.height ?? l.level ?? l.depth, `layers[${i}].z`);
    return { id: String(l.id ?? l.name ?? `L${i + 1}`), z };
  });
  for (let i = 1; i < layers.length; i++) {
    if (layers[i].z > layers[i - 1].z + eps) fail(`切层必须按 z 从高到低排列：layers[${i}] z=${layers[i].z} 高于上一层 ${layers[i - 1].z}`);
    if (Math.abs(layers[i].z - layers[i - 1].z) <= eps) fail(`切层 z 重复：${layers[i].z}（每层应有独立刀底高度）`);
  }
  const m = layers.length;

  // 逐层入口：与切层一一对应；[[x,y],...] 或 [{layer,x,y}]
  const entriesRaw = input.entries ?? input.entriesPerLayer ?? input.entry;
  if (!Array.isArray(entriesRaw) || entriesRaw.length !== m) fail(`逐层入口 entries 数量(${Array.isArray(entriesRaw) ? entriesRaw.length : 0})必须等于切层数(${m})`);
  const entry = new Array(m);
  entriesRaw.forEach((e, i) => {
    let x, y, layerRef;
    if (Array.isArray(e)) [x, y] = e;
    else if (e && typeof e === 'object') { x = e.x ?? e.cx; y = e.y ?? e.cy; layerRef = e.layer ?? e.layerId ?? e.level; }
    else fail(`第 ${i + 1} 层入口格式非法`);
    x = num(x, `entries[${i}].x`, { min: 0, max: W - 1, integer: true });
    y = num(y, `entries[${i}].y`, { min: 0, max: H - 1, integer: true });
    if (layerRef !== undefined && layerRef !== null) {
      const idx = typeof layerRef === 'number' ? layerRef - 1 : layers.findIndex(l => l.id === String(layerRef));
      if (idx >= 0 && idx !== i) fail(`入口 ${i + 1} 声明属于层 ${layerRef}，与清单顺序不符`);
    }
    entry[i] = y * W + x;
  });

  // 夹具占格
  const clampsRaw = input.clamps ?? input.fixtures ?? input.clampCells ?? [];
  if (!Array.isArray(clampsRaw)) fail('夹具 clamps 必须是格子坐标数组');
  const clamps = new Uint8Array(W * H);
  for (const c of clampsRaw) {
    const [x, y] = Array.isArray(c) ? c : [c.x, c.y];
    const cx = num(x, 'clamp.x', { min: 0, max: W - 1, integer: true });
    const cy = num(y, 'clamp.y', { min: 0, max: H - 1, integer: true });
    clamps[cy * W + cx] = 1;
  }
  for (const e of entry) if (clamps[e]) fail(`某层入口 ${cellXY(e, W)} 本身压在夹具上，无法落刀`);

  const toolOffsets = parseTool(input.tool ?? input.toolHead ?? input.cutter);
  const budget = num(input.budget?.steps ?? input.budget ?? input.feedSteps ?? input.totalSteps, '总进给步数 budget.steps',
    { min: 0, max: 1e7, integer: true });

  const wo = {
    format: FORMAT_WO,
    id: String(input.id ?? input.workOrderId ?? 'workorder'),
    W, H, dx, dy, cellArea: dx * dy,
    blank, target, layers, entry, clamps, toolOffsets, budget,
    source: input,
  };
  validateEntriesPlaceable(wo);
  return wo;
}

export function cellXY(idx, W) { return [idx % W, Math.floor(idx / W)]; }
export function xyCell(x, y, W) { return y * W + x; }

// 入口落刀本身必须对该层合法（否则该层一趟都不能开）
function validateEntriesPlaceable(C) {
  for (let l = 0; l < C.layers.length; l++) {
    const r = placement(C, C.entry[l], l);
    if (!r.ok) fail(`第 ${l + 1} 层(${C.layers[l].id}, z=${C.layers[l].z})入口 ${cellXY(C.entry[l], C.W)} 落刀非法：${r.reason}`);
  }
}

// 计算刀心在 centerIdx、第 l 层时的足迹与合法性。
// 合法性三条件：足迹不出界、不压夹、不伤比本层更高的目标料（target > z_l 即违禁）。
export function placement(C, centerIdx, l) {
  const [cx, cy] = cellXY(centerIdx, C.W);
  const z = C.layers[l].z;
  const cells = [];
  for (const [ox, oy] of C.toolOffsets) {
    const x = cx + ox, y = cy + oy;
    if (x < 0 || y < 0 || x >= C.W || y >= C.H) {
      return { ok: false, reason: '足迹出界', at: [cx, cy], cells, out: [[x, y]] };
    }
    cells.push(y * C.W + x);
  }
  for (const c of cells) if (C.clamps[c]) return { ok: false, reason: '足迹压夹具', at: [cx, cy], cells, clampCell: c };
  for (const c of cells) {
    const t = C.target[c];
    if (t !== null && t !== undefined && t > z + eps) {
      return { ok: false, reason: '伤及比本层更高的目标料', at: [cx, cy], cells, targetCell: c, targetHeight: t, layerZ: z };
    }
  }
  return { ok: true, reason: null, at: [cx, cy], cells };
}

// 几何可放置性（与层无关）：足迹在界内且不压夹
export function geometricPlacement(C, centerIdx) {
  const [cx, cy] = cellXY(centerIdx, C.W);
  const cells = [];
  for (const [ox, oy] of C.toolOffsets) {
    const x = cx + ox, y = cy + oy;
    if (x < 0 || y < 0 || x >= C.W || y >= C.H) return { ok: false, reason: '足迹出界', cells };
    cells.push(y * C.W + x);
  }
  for (const c of cells) if (C.clamps[c]) return { ok: false, reason: '足迹压夹具', cells };
  return { ok: true, cells };
}

export function loadWorkOrder(path) {
  return normalizeWorkOrder(JSON.parse(readFileSync(path, 'utf8')));
}
