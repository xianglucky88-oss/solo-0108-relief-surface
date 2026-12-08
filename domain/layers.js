// One badge sheet becomes one layer on the shared grid. Solid pixels are
// real stock; relief is the millimetre height added above that layer's base
// slab. Relief is zero where the layer holds no stock, because base
// thickness is only ever added to real material.
import {alpha} from './alpha.js';
import {mask} from './mask.js';
import {signed} from './signed.js';
import {height as reliefField} from './height.js';

export function layerOf(sheet, spec, threshold, width, height) {
  if (!sheet || !sheet.data) throw new Error(`图层 ${spec.id} 缺少像素数据。`);
  const solid = mask(alpha(sheet), threshold);
  const distance = signed(solid, width, height);
  const relief = reliefField(distance, spec.reliefWidth, spec.reliefDepth, spec.shape);
  const allowed = allowedOf(spec, width, height);
  const solidArea = solid.reduce((sum, value) => sum + value, 0);
  return { ...spec, width, height, mask: solid, distance, relief, allowed, solidArea };
}

// A layer may break the surface only where the work order permits its
// material: an explicit per-cell table first, named rectangles second, and
// otherwise the whole sheet is permitted.
export function allowedOf(spec, width, height) {
  const table = new Uint8Array(width * height);
  if (spec.allowed != null) {
    if (!Number.isInteger(spec.allowed.length) || spec.allowed.length !== width * height) {
      throw new Error(`图层 ${spec.id} 的许可露顶区须为 ${width} × ${height} 的逐格表。`);
    }
    for (let i = 0; i < table.length; i++) table[i] = spec.allowed[i] ? 1 : 0;
    return table;
  }
  if (spec.allowedRects.length) {
    for (const rect of spec.allowedRects) {
      for (let y = rect.y; y < rect.y + rect.height; y++) {
        for (let x = rect.x; x < rect.x + rect.width; x++) table[y * width + x] = rect.value;
      }
    }
    return table;
  }
  return table.fill(1);
}

// Actual received surface: base plus own relief, over real stock only.
export function surfacesOf(layers, bases) {
  return layers.map((layer, index) => {
    const surface = new Float64Array(layer.width * layer.height);
    for (let i = 0; i < surface.length; i++) {
      if (layer.mask[i]) surface[i] = bases[index] + layer.relief[i];
    }
    return surface;
  });
}
