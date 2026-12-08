// Build the stacked transparent badge: shared grid, shared zero plane, all
// thickness in millimetres. Each submitted sheet becomes a layer; base
// thickness comes from the work order's tiers and is added to real stock
// only. The highest received sheet per cell is the visible surface, and
// every layer tied on that plane must obey the permitted-material rule. If
// no admissible tier combination exists the previous product is kept.
import {workorder} from './workorder.js';
import {layerOf} from './layers.js';
import {choose, evaluate, showsOf} from './thickness.js';
import {normalsOf, FLAT} from './tilt.js';
import {wallsOf, applyWalls} from './walls.js';
import {makeHeight, makeNormals} from './baking.js';
import {rgba} from './raster.js';
import {lighting, vector} from './light.js';

const inside = (rect, x, y) =>
  x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height;

function sharedGrid(order, sheets) {
  if (!Array.isArray(sheets) || sheets.length !== order.layers.length) {
    throw new Error('徽章稿数量须与工单图层一致。');
  }
  const first = sheets[0];
  if (!first || !first.data) throw new Error('缺少第一层徽章稿。');
  const width = order.grid?.width ?? first.width;
  const height = order.grid?.height ?? first.height;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 || width > 384 || height > 384) {
    throw new Error('网格宽高须为 2–384 像素。');
  }
  for (const [index, sheet] of sheets.entries()) {
    if (!sheet || !sheet.data || sheet.width !== width || sheet.height !== height) {
      throw new Error(`共网格校验失败：第 ${index + 1} 层徽章稿与工单网格不一致。`);
    }
  }
  return { width, height };
}

// Recording order at a cell: a work-order region's stated priority outranks
// the layer's own priority; without a region the layer priority decides.
function priorityAt(order, layer, x, y) {
  const region = order.regions.find(rect => inside(rect, x, y));
  if (!region) return layer.priority;
  const at = region.ranking.indexOf(layer.id);
  return at >= 0 ? at : Infinity;
}

function ownerAt(order, layers, shows, i) {
  const width = layers[0].width, x = i % width, y = Math.floor(i / width);
  const visible = layers.filter(layer => shows[layer.index].flags[i]);
  if (!visible.length) return null;
  return visible.reduce((best, layer) =>
    priorityAt(order, layer, x, y) < priorityAt(order, best, x, y) ? layer : best);
}

function scaleOf(order) {
  let scale = 0;
  for (const layer of order.layers) scale = Math.max(scale, Math.max(...layer.tiers) + layer.reliefDepth);
  return scale || 1;
}

export function compose(raw, sheets) {
  const order = workorder(raw);
  const { width, height } = sharedGrid(order, sheets);
  const layers = order.layers.map((spec, index) =>
    layerOf(sheets[index], spec, order.threshold, width, height));
  const best = choose(order, layers);
  if (!best) return null;
  return finish(order, layers, best);
}

// Re-open an earlier composition without changing its surfaces, e.g. to
// re-shade it. The chosen bases are kept as they were, so the received
// surfaces, contact area and exposure are recomputed from those bases rather
// than from a fresh tier search.
export function reopen(order, layers, bases, shows) {
  const pick = { bases, total: bases.reduce((sum, base) => sum + base, 0) };
  const result = evaluate(order, layers, pick);
  return finish(order, layers, { ...result, shows: shows ?? showsOf(order, layers, result) });
}

function finish(order, layers, best) {
  const { width, height } = layers[0], n = width * height;
  const shows = best.shows;
  const normals = normalsOf(layers, best.surfaces, shows);
  const walls = wallsOf(order, layers, best.top, shows, order.surface.sameHeight);
  applyWalls(normals, walls);

  // The visible normal at each cell follows the recording owner. Empty
  // cells read straight up, so a blank sheet still exports a valid map.
  const combined = new Float32Array(n * 3), owner = new Int16Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const layer = ownerAt(order, layers, shows, i);
    if (!layer) { combined.set(FLAT, i * 3); continue; }
    owner[i] = layer.index;
    combined.set(normals[layer.index].subarray(i * 3, i * 3 + 3), i * 3);
  }

  const scale = scaleOf(order);
  const received = Array.from(best.top, value => (value === -Infinity ? 0 : value));
  const coverage = Uint8Array.from(best.top, value => (value === -Infinity ? 0 : 1));
  const heightMap = makeHeight(received, width, height, scale);
  const normalMap = makeNormals(combined, width, height);

  return {
    width, height, order, layers, bases: best.pick.bases, totalBase: best.pick.total,
    surfaces: best.surfaces, tops: best.top, shows, normals, combined, owner, coverage,
    walls, contact: best.contact, rejected: best.rejected, scale, received, heightMap, normalMap
  };
}

// Per-layer inspection: sheets that reach the top plane, their exposed area,
// and whether every flush top cell really reads straight up. A flush cell is
// exposed on the top plane with every existing exposed neighbour also on that
// same plane, so a slope cell is not flush. Flush cells must read flat.
export function inspect(result) {
  return result.layers.map((layer, index) => {
    const flags = result.shows[index].flags, top = result.tops, normals = result.normals[index];
    const width = result.width, height = result.height;
    let flush = 0, flushOk = 0, wallsOwned = 0;
    const risers = new Set();
    for (const wall of result.walls) if (wall.owners.includes(index)) risers.add(wall.high);
    for (let i = 0; i < flags.length; i++) {
      if (!flags[i] || risers.has(i)) continue;
      const x = i % width, y = Math.floor(i / width);
      const neighbours = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]
        .filter(([nx, ny]) => nx >= 0 && ny >= 0 && nx < width && ny < height && flags[ny * width + nx]);
      if (!neighbours.length) continue;
      const flushCell = neighbours.every(([nx, ny]) =>
        Math.abs(top[ny * width + nx] - top[i]) <= result.order.surface.sameHeight);
      if (!flushCell) continue;
      flush++;
      const normal = Array.from(normals.subarray(i * 3, i * 3 + 3));
      if (Math.abs(normal[0]) < 1e-6 && Math.abs(normal[1]) < 1e-6 && normal[2] > 0) flushOk++;
    }
    for (const wall of result.walls) if (wall.owners[0] === index) wallsOwned++;
    return {
      id: layer.id, name: layer.name, material: layer.material, base: result.bases[index],
      exposed: result.shows[index].area, flush, flushOk, walls: wallsOwned
    };
  });
}

// Section profile at the work-order cut line, one sample per grid cell
// perpendicular to it. Each sample carries the received top height, the
// recording material, and the visible normal.
export function section(result, at = result.order.section.at) {
  const { width, height, order } = result;
  const row = order.section.axis === 'row';
  const count = row ? width : height;
  const samples = [];
  for (let k = 0; k < count; k++) {
    const x = row ? k : at, y = row ? at : k;
    const i = y * width + x;
    samples.push({
      x, y, height: result.tops[i] === -Infinity ? null : result.tops[i],
      owner: result.owner[i] < 0 ? null : result.layers[result.owner[i]].material,
      normal: Array.from(result.combined.subarray(i * 3, i * 3 + 3))
    });
  }
  return { axis: order.section.axis, at, samples };
}

// Re-shade the existing product from the work-order section side, or from
// any azimuth/elevation the viewer picks, without re-baking thickness.
export function shade(result, azimuth, elevation) {
  const { width, height, combined, owner, coverage, layers } = result;
  const out = rgba(width, height), direction = vector(azimuth, elevation);
  for (let i = 0; i < width * height; i++) {
    if (!coverage[i] || owner[i] < 0) { out.data.set([35, 39, 43, 255], i * 4); continue; }
    const normal = Array.from(combined.subarray(i * 3, i * 3 + 3));
    const light = lighting(normal, direction);
    const colour = layers[owner[i]].color;
    out.data.set([colour[0] * light, colour[1] * light, colour[2] * light, 255], i * 4);
  }
  return out;
}

// Probe one cell of the composed product.
export function inspectCell(result, x, y) {
  if (x < 0 || y < 0 || x >= result.width || y >= result.height) throw new Error('像素超出网格。');
  const i = y * result.width + x, owner = result.owner[i];
  return {
    x, y, covered: Boolean(result.coverage[i]),
    height: result.tops[i] === -Infinity ? 0 : result.tops[i],
    material: owner < 0 ? null : result.layers[owner].material,
    layer: owner < 0 ? null : result.layers[owner].id,
    normal: Array.from(result.combined.subarray(i * 3, i * 3 + 3)),
    exposed: owner < 0 ? [] : result.shows.map((info, k) => (info.flags[i] ? result.layers[k].id : null)).filter(Boolean)
  };
}
