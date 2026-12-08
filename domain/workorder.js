// Normalise a badge work order: shared grid, per-layer base-thickness
// tiers, the contact zone and its inter-layer height gap / area floor, the
// permitted exposed material per place, and the recording priority there.
// All lengths are millimetres above the shared zero plane.
const FORMAT = 'badge-workorder/1';
const MAX_LAYERS = 8;

const fail = message => { throw new Error(message); };
const isObject = value => value && typeof value === 'object' && !Array.isArray(value);
const integer = (value, name, min = 1) => {
  if (typeof value !== 'number' || !Number.isInteger(value)) fail(`${name}须为整数。`);
  if (value < min) fail(`${name}不能小于 ${min}。`);
  return value;
};
const millimetres = (value, name, min = 0, max = 30) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${name}须为数值。`);
  if (value < min || value > max) fail(`${name}须在 ${min} 到 ${max} 毫米之间。`);
  return value;
};

function rectangle(raw, name, grid, needSize = true) {
  if (!isObject(raw)) fail(`${name}须为矩形。`);
  const x = integer(raw.x ?? 0, `${name}的横坐标`, 0);
  const y = integer(raw.y ?? 0, `${name}的纵坐标`, 0);
  const width = needSize ? integer(raw.width, `${name}的宽度`) : grid?.width ?? 1;
  const height = needSize ? integer(raw.height, `${name}的高度`) : grid?.height ?? 1;
  if (grid && (x + width > grid.width || y + height > grid.height)) fail(`${name}超出网格。`);
  return { x, y, width, height };
}

function channels(raw, name) {
  if (!Array.isArray(raw) || raw.length !== 3) fail(`${name}的显色须为三个通道值。`);
  return raw.map(value => Math.round(millimetres(value, `${name}的显色通道`, 0, 255)));
}

export function workorder(raw) {
  if (!isObject(raw)) fail('工单须为对象。');
  if (raw.format != null && raw.format !== FORMAT) fail('不支持的工单格式。');
  const threshold = integer(raw.threshold ?? 128, '透明门限');
  if (threshold > 255) fail('透明门限须为 1 到 255 的整数。');
  let grid = null;
  if (raw.grid != null) {
    grid = {
      width: integer(raw.grid.width, '网格宽度', 2),
      height: integer(raw.grid.height, '网格高度', 2)
    };
    if (grid.width > 384 || grid.height > 384) fail('网格尺寸不能超过 384 × 384。');
  }
  if (!Array.isArray(raw.layers) || !raw.layers.length) fail('工单须给出至少一层徽章稿。');
  if (raw.layers.length > MAX_LAYERS) fail(`工单最多支持 ${MAX_LAYERS} 层徽章稿。`);

  const ids = new Set(), names = new Map();
  const layers = raw.layers.map((spec, index) => {
    if (!isObject(spec)) fail('图层定义须为对象。');
    const id = spec.id ?? `layer-${index + 1}`;
    if (typeof id !== 'string' || !id.trim()) fail('图层编号不能为空。');
    if (ids.has(id)) fail(`图层编号重复：${id}。`);
    ids.add(id);
    const name = typeof spec.name === 'string' && spec.name ? spec.name : id;
    const material = typeof spec.material === 'string' && spec.material ? spec.material : name;
    if (names.has(material) && names.get(material) !== id) fail(`材料重名：${material}。`);
    names.set(material, id);
    if (!Array.isArray(spec.tiers) || !spec.tiers.length) fail(`图层 ${id} 缺少底厚档。`);
    const tiers = [...new Set(spec.tiers.map((tier, i) => millimetres(tier, `图层 ${id} 的第 ${i + 1} 个底厚档`)))]
      .sort((a, b) => a - b);
    if (!tiers.length) fail(`图层 ${id} 缺少底厚档。`);
    const relief = spec.relief ?? {};
    const reliefWidth = millimetres(relief.width ?? 1, `图层 ${id} 的坡宽`, 1, 64);
    const reliefDepth = millimetres(relief.depth ?? 0, `图层 ${id} 的浮雕厚度`);
    const shape = relief.shape ?? 'soft';
    if (shape !== 'soft' && shape !== 'straight') fail(`图层 ${id} 的剖面无效。`);
    const priority = integer(spec.priority ?? index, `图层 ${id} 的显色优先级`, 0);
    return {
      id, name, material, index, tiers, reliefWidth, reliefDepth, shape, priority,
      allowTop: spec.allowTop !== false,
      allowed: spec.allowed ?? null,
      allowedRects: (spec.allowedRects ?? []).map((rect, i) =>
        ({ ...rectangle(rect, `图层 ${id} 的第 ${i + 1} 个许可区`, grid), value: rect.value === 0 ? 0 : 1 })),
      color: channels(spec.color ?? [196, 142, 86], `图层 ${id}`)
    };
  });

  const materialOf = value => {
    if (typeof value !== 'string') fail('许可露顶材料须使用图层编号或材料名。');
    if (ids.has(value)) return value;
    if (!names.has(value)) fail(`许可露顶材料未在工单中定义：${value}。`);
    return names.get(value);
  };

  const regions = (raw.regions ?? []).map((spec, index) => {
    const name = `第 ${index + 1} 个许可区`;
    if (!isObject(spec)) fail(`${name}须为对象。`);
    const rect = rectangle(spec, name, grid);
    if (!Array.isArray(spec.materials) || !spec.materials.length) fail(`${name}须给出许可露顶材料。`);
    const materials = [...new Set(spec.materials.map(materialOf))];
    const ranking = (spec.priority ?? spec.materials).map(materialOf);
    if (ranking.length !== materials.length || new Set(ranking).size !== ranking.length) {
      fail(`${name}的显色优先级须与许可材料一一对应。`);
    }
    return { ...rect, name, materials, ranking };
  });

  const contact = raw.contact ?? {};
  const maxGap = millimetres(contact.maxGap ?? 0, '接触高差上限');
  const minArea = integer(contact.minArea ?? 0, '接触面积下限', 0);
  const zone = contact.region == null ? null : rectangle(contact.region, '接触区', grid);
  const sameHeight = millimetres(raw.surface?.sameHeight ?? 1e-6, '平齐容差', 0, 1);

  const axis = raw.section?.axis === 'row' ? 'row' : 'column';
  const at = raw.section?.at == null ? 0 : integer(raw.section.at, '剖线位置', 0);
  if (grid && at >= (axis === 'row' ? grid.height : grid.width)) fail('剖线位置超出网格。');
  const side = raw.section?.side === 'negative' ? 'negative' : 'positive';

  return {
    format: FORMAT, unit: 'mm', threshold, grid, layers, regions,
    contact: { maxGap, minArea, zone },
    surface: { sameHeight },
    section: { axis, at, side }
  };
}

// The work-order section line tells which side the inspection light grazes
// from: a row cut runs along X, a column cut runs along Y, and the named
// side picks one end of that axis.
export function sectionLight(order) {
  const axis = order.section.axis === 'row' ? 0 : 90;
  return (axis + (order.section.side === 'negative' ? 180 : 0) + 360) % 360;
}
