// 硬影反推 · 工单契约
//
// 工单（work order）描述一次“由硬影照片反推浮雕高度”的烘焙任务：
//   - grid：横纵毫米格距 dxMm / dyMm 与行列数 rows / cols（行 r 向下、列 c 向右）
//   - tiers：格心高度档（允许的离散高度，单位 mm，非负、升序）
//   - measurements：若干实测格心高度（精确值，强制固定）
//   - edgeMaxDiffMm：共边（四邻接）格心高差上限
//   - outline：透明轮廓图（PNG），按格心采样 alpha 得到“轮廓内实格”；
//     也可用 inside 内联掩码直接给出
//   - lights：逐灯的来向（行/列/对角八向）与每步升高 riseMm，以及按格心
//     标注的亮 / 影 / 未判（labels 矩阵或 photo 照片，照片按格心亮度分类）
//   - newLights：校样阶段要复查的新灯（同构来向 + 每步升高，或 azimuth/elevation）
//
// 坐标约定（与既有 domain/light.js、domain/normals.js 一致）：
//   r 轴向下（图像 +Y），c 轴向右（图像 +X），高度 z 向上（mm）。
//   light.step = {dr, dc} 表示“从被照格心朝向光源”的一个索引步；
//   沿该方向第 k 个格心处，光线相对被照点柱顶升高 k * riseMm。

export const LIT = 'lit';
export const SHADOW = 'shadow';
export const UNKNOWN = 'unknown';

export const LABEL_CODE = Object.freeze({[UNKNOWN]: 0, [LIT]: 1, [SHADOW]: 2});
export const CODE_LABEL = Object.freeze({0: UNKNOWN, 1: LIT, 2: SHADOW});

const LIT_TOKENS = new Set([
  'lit', 'bright', 'light', 'on', 'clear', 'y', 'yes', 'true', '1', '+',
  '亮', '亮格', '明亮', '受光', '光',
]);
const SHADOW_TOKENS = new Set([
  'shadow', 'shade', 'shaded', 'dark', 'off', 'n', 'no', 'false', '0', '-', '#',
  '影', '阴影', '影子', '暗', '黑影',
]);
const UNKNOWN_TOKENS = new Set([
  'unknown', 'unjudged', 'unrated', 'none', 'na', 'n/a', '?', 'u', 'x', '*',
  '2', '', 'null', 'undefined',
  '未判', '未定', '未标注', '未知', '待判',
]);

// 把任意标注写法归一为 lit | shadow | unknown。
export function parseLabel(value) {
  if (value === null || value === undefined) return UNKNOWN;
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value === 1) return LIT;
    if (value === 0) return SHADOW;
    return UNKNOWN; // 2 / -1 / 其它编码一律视为未判
  }
  const token = String(value).trim().toLowerCase();
  if (LIT_TOKENS.has(token)) return LIT;
  if (SHADOW_TOKENS.has(token)) return SHADOW;
  if (UNKNOWN_TOKENS.has(token)) return UNKNOWN;
  // 容忍 “lit:...” 之类
  if (token.startsWith('lit') || token.includes('亮')) return LIT;
  if (token.startsWith('shadow') || token.includes('影')) return SHADOW;
  throw new WorkOrderError('observations', `无法识别的格心标注：${JSON.stringify(value)}（只接受 亮/lit、影/shadow、未判/unknown）`);
}

// 来向词表：值为“从场景格心朝向光源”的索引步 (dr, dc)。
const DIR_TABLE = new Map(Object.entries({
  top: [-1, 0], north: [-1, 0], n: [-1, 0], up: [-1, 0], 'row-': [-1, 0],
  '上': [-1, 0], '上方': [-1, 0], '顶部': [-1, 0], '上边': [-1, 0],
  bottom: [1, 0], south: [1, 0], s: [1, 0], down: [1, 0], 'row+': [1, 0],
  '下': [1, 0], '下方': [1, 0], '底部': [1, 0], '下边': [1, 0],
  left: [0, -1], west: [0, -1], w: [0, -1], 'col-': [0, -1],
  '左': [0, -1], '左方': [0, -1], '左侧': [0, -1], '左边': [0, -1],
  right: [0, 1], east: [0, 1], e: [0, 1], 'col+': [0, 1],
  '右': [0, 1], '右方': [0, 1], '右侧': [0, 1], '右边': [0, 1],
  'top-left': [-1, -1], tl: [-1, -1], nw: [-1, -1], northwest: [-1, -1], 'up-left': [-1, -1],
  'diag-tl': [-1, -1], 'diagonal-tl': [-1, -1], 'diagonal-nw': [-1, -1],
  '左上': [-1, -1], '左上方': [-1, -1], '左上角': [-1, -1],
  'top-right': [-1, 1], tr: [-1, 1], ne: [-1, 1], northeast: [-1, 1], 'up-right': [-1, 1],
  'diag-tr': [-1, 1], 'diagonal-tr': [-1, 1], 'diagonal-ne': [-1, 1],
  '右上': [-1, 1], '右上方': [-1, 1], '右上角': [-1, 1],
  'bottom-left': [1, -1], bl: [1, -1], sw: [1, -1], southwest: [1, -1], 'down-left': [1, -1],
  'diag-bl': [1, -1], 'diagonal-bl': [1, -1], 'diagonal-sw': [1, -1],
  '左下': [1, -1], '左下方': [1, -1], '左下角': [1, -1],
  'bottom-right': [1, 1], br: [1, 1], se: [1, 1], southeast: [1, 1], 'down-right': [1, 1],
  'diag-br': [1, 1], 'diagonal-br': [1, 1], 'diagonal-se': [1, 1],
  '右下': [1, 1], '右下方': [1, 1], '右下角': [1, 1],
}));

const DIR_NAME = new Map([
  ['-1,0', 'top'], ['1,0', 'bottom'], ['0,-1', 'left'], ['0,1', 'right'],
  ['-1,-1', 'top-left'], ['-1,1', 'top-right'], ['1,-1', 'bottom-left'], ['1,1', 'bottom-right'],
]);

export class WorkOrderError extends Error {
  // kind: 'ruler' 尺规（格距/档位/高差上限/轮廓/来向参数）冲突或非法；
  //       'observations' 观测内容冲突；'format' 工单文件本身无法解析。
  constructor(kind, message, details = {}) {
    super(message);
    this.name = 'WorkOrderError';
    this.kind = kind;
    this.details = details;
  }
}

function asInt(value, name, {min = 1, max = 1024} = {}) {
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n)) {
    throw new WorkOrderError('ruler', `尺规参数 ${name} 必须是整数，收到 ${JSON.stringify(value)}。`);
  }
  if (n < min || n > max) throw new WorkOrderError('ruler', `尺规参数 ${name}=${n} 超出允许范围 [${min}, ${max}]。`);
  return n;
}

function asMm(value, name, {nonNegative = false, positive = false} = {}) {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new WorkOrderError('ruler', `尺规参数 ${name} 必须是有限数值（mm），收到 ${JSON.stringify(value)}。`);
  if (positive && n <= 0) throw new WorkOrderError('ruler', `尺规参数 ${name} 必须为正数，收到 ${n}。`);
  if (nonNegative && n < 0) throw new WorkOrderError('ruler', `尺规参数 ${name} 不能为负，收到 ${n}。`);
  return n;
}

// 解析来向。接受：
//   字符串词表（"top" / "上" / "NW" ...）
//   { from: "top" } 或 { toward: [dr,dc] } / { step: [dr,dc] } / { direction: [dr,dc] }
// 注意 direction/toward/step 一律按“朝向光源”的索引步解释。
export function parseDirection(spec, where = '灯') {
  if (spec == null) throw new WorkOrderError('ruler', `${where} 缺少来向（from / toward）。`);
  if (typeof spec === 'string') {
    const key = spec.trim().toLowerCase().replace(/\s+/g, '');
    const step = DIR_TABLE.get(key) || DIR_TABLE.get(spec.trim());
    if (!step) throw new WorkOrderError('ruler', `${where} 来向无法识别：${JSON.stringify(spec)}（需为行/列/对角八向之一）。`);
    return finalizeStep(step, where);
  }
  if (typeof spec === 'object') {
    const token = spec.from ?? spec.source ?? spec.comesFrom ?? spec.side;
    if (token != null) return parseDirection(token, where);
    const raw = spec.toward ?? spec.step ?? spec.direction ?? spec.vector;
    if (Array.isArray(raw) && raw.length === 2) {
      return finalizeStep([Number(raw[0]), Number(raw[1])], where);
    }
  }
  throw new WorkOrderError('ruler', `${where} 来向必须是八向词表或 [dr,dc]，收到 ${JSON.stringify(spec)}。`);
}

function finalizeStep([dr, dc], where) {
  if (![dr, dc].every(n => Number.isInteger(n) && [-1, 0, 1].includes(n)) || (dr === 0 && dc === 0)) {
    throw new WorkOrderError('ruler', `${where} 来向步长必须是八向之一（分量 ∈ {-1,0,1} 且不同时为 0），收到 [${dr},${dc}]。`);
  }
  const kind = dr !== 0 && dc !== 0 ? 'diag' : (dr !== 0 ? 'row' : 'col');
  return {dr, dc, kind, name: DIR_NAME.get(`${dr},${dc}`) ?? `[${dr},${dc}]`};
}

// 由 JSON 数值的书写精度决定定点缩放，保证“严格高过”用整数比较、不踩浮点边界。
export function decimalDigits(n) {
  const s = String(n);
  if (/[eE]/.test(s)) {
    const [mantissa, exp] = s.split(/[eE]/);
    const frac = (mantissa.split('.')[1] || '').length;
    return Math.max(0, frac - Number(exp));
  }
  return (s.split('.')[1] || '').length;
}

export function fixedScale(values, maxDigits = 9) {
  let digits = 0;
  for (const v of values) digits = Math.max(digits, Math.min(maxDigits, decimalDigits(Number(v))));
  return {scale: 10 ** digits, digits};
}

export const toFixed = (value, scale) => Math.round(Number(value) * scale);
export const fromFixed = (fixed, scale, digits) => Number((fixed / scale).toFixed(digits));

// 把轮廓图（RGBA）按格心采样成 inside 掩码。
// 网格铺满整图：格 (r,c) 中心映射到像素 ((c+0.5)*W/cols, (r+0.5)*H/rows)。
export function sampleOutline(image, rows, cols, threshold = 128) {
  if (!image || !ArrayBuffer.isView(image.data)) {
    throw new WorkOrderError('ruler', '透明轮廓图像不可用：需要解码后的 RGBA 像素。');
  }
  const {width: W, height: H, data} = image;
  if (W < 1 || H < 1) throw new WorkOrderError('ruler', '透明轮廓图像尺寸为空。');
  const inside = new Uint8Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const px = Math.min(W - 1, Math.floor(((c + 0.5) * W) / cols));
      const py = Math.min(H - 1, Math.floor(((r + 0.5) * H) / rows));
      const alpha = data[(py * W + px) * 4 + 3];
      if (alpha >= threshold) inside[r * cols + c] = 1; // 刚好达到阈值纳入（与既有门限约定一致）
    }
  }
  return inside;
}

// 把照片按格心亮度分类为 亮/影/未判。
export function classifyPhoto(image, rows, cols, {shadowThreshold = 90, litThreshold = 160} = {}) {
  const {width: W, height: H, data} = image;
  const labels = new Int8Array(rows * cols);
  const counts = {[LIT]: 0, [SHADOW]: 0, [UNKNOWN]: 0};
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const px = Math.min(W - 1, Math.floor(((c + 0.5) * W) / cols));
      const py = Math.min(H - 1, Math.floor(((r + 0.5) * H) / rows));
      const i = (py * W + px) * 4;
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      let label = UNKNOWN;
      if (lum <= shadowThreshold) label = SHADOW;
      else if (lum >= litThreshold) label = LIT;
      labels[r * cols + c] = LABEL_CODE[label];
      counts[label]++;
    }
  }
  return {labels, counts};
}

function coerceLabelMatrix(rawLabels, rows, cols, where) {
  let cells;
  if (Array.isArray(rawLabels) && rawLabels.length === rows && rawLabels.every(row => Array.isArray(row))) {
    cells = rawLabels.flat();
  } else if (Array.isArray(rawLabels)) {
    cells = rawLabels;
  } else {
    throw new WorkOrderError('observations', `${where} 的标注必须是 ${rows}×${cols} 矩阵或长度 ${rows * cols} 的数组。`);
  }
  if (cells.length !== rows * cols) {
    throw new WorkOrderError('observations', `${where} 标注数量 ${cells.length} 与格心数 ${rows * cols}（${rows}×${cols}）不符。`);
  }
  const codes = new Int8Array(rows * cols);
  const counts = {[LIT]: 0, [SHADOW]: 0, [UNKNOWN]: 0};
  for (let i = 0; i < cells.length; i++) {
    const label = parseLabel(cells[i]);
    codes[i] = LABEL_CODE[label];
    counts[label]++;
  }
  return {codes, counts};
}

function coerceInside(raw, rows, cols) {
  if (raw == null) return null;
  let cells;
  if (Array.isArray(raw) && raw.length === rows && raw.every(row => Array.isArray(row))) cells = raw.flat();
  else if (Array.isArray(raw) && raw.length === rows * cols) cells = raw;
  else throw new WorkOrderError('ruler', `内联轮廓 inside 必须是 ${rows}×${cols} 的 0/1 矩阵。`);
  if (cells.length !== rows * cols) throw new WorkOrderError('ruler', 'inside 掩码数量与网格尺寸不符。');
  const mask = new Uint8Array(rows * cols);
  for (let i = 0; i < cells.length; i++) {
    const v = cells[i];
    mask[i] = v === true || v === 1 || v === '1' || v === 'inside' ? 1 : 0;
  }
  return mask;
}

function parseMeasurements(raw, rows, cols) {
  const list = [];
  const push = (r, c, h, where) => {
    r = Number(r); c = Number(c); h = Number(h);
    if (!Number.isInteger(r) || !Number.isInteger(c) || r < 0 || r >= rows || c < 0 || c >= cols) {
      throw new WorkOrderError('ruler', `${where} 实测格坐标越界：[${r},${c}]，网格为 ${rows}×${cols}。`);
    }
    if (!Number.isFinite(h) || h < 0) throw new WorkOrderError('ruler', `${where} 实测高度非法：${h}。`);
    list.push({r, c, mm: h});
  };
  if (raw == null) return list;
  if (Array.isArray(raw)) {
    raw.forEach((item, i) => {
      if (Array.isArray(item)) push(item[0], item[1], item[2], `实测 #${i + 1}`);
      else if (item && typeof item === 'object') push(item.r ?? item.row, item.c ?? item.col, item.h ?? item.height ?? item.value, `实测 #${i + 1}`);
      else throw new WorkOrderError('ruler', `实测条目 #${i + 1} 格式非法。`);
    });
  } else if (typeof raw === 'object') {
    for (const [key, h] of Object.entries(raw)) {
      const m = String(key).match(/^\s*(\d+)\s*[,，:\/\s]\s*(\d+)\s*$/);
      if (!m) throw new WorkOrderError('ruler', `实测键 "${key}" 应为 "行,列"（如 "3,2"）。`);
      push(m[1], m[2], h, `实测 ${key}`);
    }
  } else {
    throw new WorkOrderError('ruler', 'measurements 必须是对象、数组或 [r,c,h] 列表。');
  }
  // 同格重复实测必须一致。
  const seen = new Map();
  for (const m of list) {
    const id = m.r * cols + m.c;
    if (seen.has(id) && seen.get(id) !== m.mm) {
      throw new WorkOrderError('ruler', `格 [${m.r},${m.c}] 存在互相矛盾的实测高：${seen.get(id)} 与 ${m.mm}。`);
    }
    seen.set(id, m.mm);
  }
  return list;
}

// 归一化工单。images: { outline?: RGBAImage, photos?: RGBAImage[]（与 lights 平行）}
export function normalizeOrder(raw, images = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new WorkOrderError('format', '工单根节点必须是 JSON 对象。');
  }
  const notices = [];
  const grid = raw.grid && typeof raw.grid === 'object' ? raw.grid : raw;
  const rows = asInt(grid.rows ?? grid.r ?? grid.height ?? raw.rows, 'grid.rows');
  const cols = asInt(grid.cols ?? grid.c ?? grid.width ?? raw.cols, 'grid.cols');
  const dxMm = asMm(grid.dxMm ?? grid.dx ?? grid.spacingX ?? grid.cellWidth ?? raw.dxMm, 'grid.dxMm', {positive: true});
  const dyMm = asMm(grid.dyMm ?? grid.dy ?? grid.spacingY ?? grid.cellHeight ?? raw.dyMm, 'grid.dyMm', {positive: true});

  const tierRaw = raw.tiers ?? raw.heightTiers ?? raw.levels ?? raw.heights;
  if (!Array.isArray(tierRaw) || tierRaw.length === 0) {
    throw new WorkOrderError('ruler', '工单缺少格心高度档 tiers（非空数值数组，单位 mm）。');
  }
  const tiersMm = [...new Set(tierRaw.map(v => asMm(v, 'tiers', {nonNegative: true})))] .sort((a, b) => a - b);
  const edgeMm = asMm(raw.edgeMaxDiffMm ?? raw.edgeLimitMm ?? raw.maxEdgeDiffMm ?? raw.edgeDiffMm ?? raw.edgeLimit, 'edgeMaxDiffMm', {nonNegative: true});
  const alphaThreshold = raw.alphaThreshold ?? raw.outlineThreshold ?? 128;
  if (!Number.isFinite(alphaThreshold) || alphaThreshold < 0 || alphaThreshold > 255) {
    throw new WorkOrderError('ruler', `alphaThreshold 须在 0–255 之间，收到 ${alphaThreshold}。`);
  }

  const measurements = parseMeasurements(raw.measurements ?? raw.measured ?? raw.实测, rows, cols);

  // 定点尺度：覆盖所有进入约束比较的数值。
  const scaleValues = [...tiersMm, edgeMm, ...measurements.map(m => m.mm)];
  const lightRawList = raw.lights ?? raw.photos ?? raw.lamps ?? [];
  if (!Array.isArray(lightRawList)) throw new WorkOrderError('format', 'lights 必须是数组。');
  for (const l of lightRawList) {
    if (l && typeof l === 'object') scaleValues.push(Number(l.riseMm ?? l.rise ?? l.stepRise ?? l.perStep ?? l.elevationStep ?? 0));
  }
  const newRawList = raw.newLights ?? raw.proofLights ?? raw.checkLights ?? [];
  if (Array.isArray(newRawList)) {
    for (const l of newRawList) {
      if (l && typeof l === 'object' && l.azimuth == null) {
        scaleValues.push(Number(l.riseMm ?? l.rise ?? l.stepRise ?? l.perStep ?? 0));
      }
    }
  }
  const {scale, digits} = fixedScale(scaleValues);
  const tiersScaled = tiersMm.map(v => toFixed(v, scale));
  const edgeScaled = toFixed(edgeMm, scale);
  const measAt = new Int32Array(rows * cols).fill(-1);
  for (const m of measurements) measAt[m.r * cols + m.c] = toFixed(m.mm, scale);

  // 轮廓内实格。
  let inside = coerceInside(raw.inside ?? raw.mask ?? raw.outlineMask, rows, cols);
  let insideSource = inside ? 'inline' : null;
  if (!inside) {
    if (images.outline) {
      inside = sampleOutline(images.outline, rows, cols, alphaThreshold);
      insideSource = 'outline.png';
    } else if (raw.outline) {
      throw new WorkOrderError('format', `工单引用了轮廓图 ${raw.outline}，但调用方未提供解码图像。`);
    } else {
      inside = new Uint8Array(rows * cols).fill(1);
      insideSource = 'all';
      notices.push('未提供透明轮廓或 inside 掩码，按整网均为轮廓内实格处理。');
    }
  }
  const insideCount = inside.reduce((a, b) => a + b, 0);
  if (insideCount === 0) throw new WorkOrderError('ruler', '透明轮廓在格心采样后没有任何轮廓内实格。');
  for (const m of measurements) {
    if (!inside[m.r * cols + m.c]) {
      throw new WorkOrderError('ruler', `实测格 [${m.r},${m.c}] 位于透明轮廓之外，与“只有轮廓内柱顶”矛盾。`, {measurement: m});
    }
  }

  const photoShadowThreshold = raw.photoShadowThreshold ?? 90;
  const photoLitThreshold = raw.photoLitThreshold ?? 160;

  const normalizeLight = (l, i, {isNew = false} = {}) => {
    if (!l || typeof l !== 'object') throw new WorkOrderError('format', `第 ${i + 1} 盏灯的描述必须是对象。`);
    const id = String(l.id ?? l.name ?? `${isNew ? 'new' : 'L'}${i + 1}`);
    const dirSpec = l.from ?? l.toward ?? l.step ?? l.direction;
    let step = null;
    let az = null;
    let el = null;
    const hasAngles = l.azimuth != null && l.elevation != null;
    if (isNew && hasAngles && dirSpec == null) {
      // 复查新灯允许任意方位/仰角（仅用于渲染真实落影）。
      az = Number(l.azimuth); el = Number(l.elevation);
      if (![az, el].every(Number.isFinite)) throw new WorkOrderError('ruler', `灯 ${id} 的 azimuth/elevation 必须是数值。`);
      if (el < -90 || el > 90) throw new WorkOrderError('ruler', `灯 ${id} 仰角须在 -90–90。`);
    } else {
      // 照片灯必须是行/列/对角八向来向（观测模型沿格线严格挡光）；
      // 新灯若给了方向同样走精确格线分类。
      if (hasAngles && dirSpec == null && !isNew) {
        throw new WorkOrderError('ruler', `照片灯 ${id} 必须给行/列/对角来向（from 或 toward），不能只用 azimuth/elevation。`);
      }
      step = parseDirection(dirSpec ?? l, `灯 ${id}`);
      if (hasAngles) { az = Number(l.azimuth); el = Number(l.elevation); }
    }
    const riseMm = asMm(l.riseMm ?? l.rise ?? l.stepRise ?? l.perStep ?? l.elevationStep ?? 0, `灯 ${id} 的每步升高`, {nonNegative: true});
    const light = {
      id, step, az, el,
      dirName: step ? step.name : `az${az}/el${el}`,
      kind: step ? step.kind : 'free',
      riseMm, riseScaled: toFixed(riseMm, scale),
    };
    if (!isNew) {
      let codes = null;
      let counts = null;
      const labelRaw = l.labels ?? l.marks ?? l.gridLabels ?? l.observations;
      if (labelRaw != null) {
        ({codes, counts} = coerceLabelMatrix(labelRaw, rows, cols, `灯 ${id}`));
      } else if (images.photos && images.photos[i]) {
        ({labels: codes, counts} = classifyPhoto(images.photos[i], rows, cols, {
          shadowThreshold: l.photoShadowThreshold ?? photoShadowThreshold,
          litThreshold: l.photoLitThreshold ?? photoLitThreshold,
        }));
        notices.push(`灯 ${id} 由照片 ${l.photo ?? `#${i + 1}`} 按格心亮度分类：亮 ${counts[LIT]} / 影 ${counts[SHADOW]} / 未判 ${counts[UNKNOWN]}。`);
      } else {
        codes = new Int8Array(rows * cols);
        counts = {[LIT]: 0, [SHADOW]: 0, [UNKNOWN]: rows * cols};
        notices.push(`灯 ${id} 没有格心标注，该灯不产生观测约束。`);
      }
      light.labels = codes;
      light.labelCounts = counts;
    }
    return light;
  };

  const lights = lightRawList.map((l, i) => normalizeLight(l, i));
  const newLights = Array.isArray(newRawList) ? newRawList.map((l, i) => normalizeLight(l, i, {isNew: true})) : [];

  const heightMaxMm = asMm(raw.heightMaxMm ?? raw.heightScaleMm ?? Math.max(...tiersMm, ...measurements.map(m => m.mm)), 'heightMaxMm', {nonNegative: true});
  const cellPx = Math.max(1, Math.min(128, Number(raw.cellPx ?? raw.draftCellPx ?? 24) || 24));

  return {
    format: 'qiling-shadow-workorder/1',
    id: raw.id ?? raw.workOrderId ?? 'unnamed',
    rows, cols, dxMm, dyMm,
    tiersMm, tiersScaled, scale, digits,
    edgeMm, edgeScaled,
    measurements, measAt,
    inside, insideSource, insideCount,
    lights, newLights,
    heightMaxMm, cellPx, alphaThreshold,
    photoShadowThreshold, photoLitThreshold,
    notices,
  };
}
