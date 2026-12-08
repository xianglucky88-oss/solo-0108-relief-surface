// Pick base-thickness tiers for the stacked badge.
//
// A combination assigns one permitted tier to every layer. Base thickness is
// only ever added to real stock, so an empty cell carries nothing and a layer
// with no material contributes no base. The received surface of a layer is its
// base plus its own relief; the visible badge surface is the highest received
// sheet per cell.
//
// Contact counts a cell once when at least two layers both hold real stock
// there and some pair of their received surfaces is within the work-order
// height gap; such cells must total at least the work-order area floor. Only
// cells inside the contact zone are considered.
//
// A combination is admissible when the contact floor is met, no layer that may
// not show material reaches the top plane, and every cell on the visible top
// plane is covered by material the work order permits there. When several
// layers tie on the same top plane they must all comply.
//
// Among admissible combinations the smallest total base thickness wins.
// Equal totals keep the earlier work-order arrangement. When none qualify the
// caller keeps the previous product.
import {surfacesOf} from './layers.js';

const inside = (rect, x, y) =>
  x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height;

export function combinations(layers) {
  const out = [];
  const walk = (index, bases) => {
    if (index === layers.length) {
      // Base thickness only adds real material, so a layer with no stock
      // contributes nothing to the total even though it still picks a tier.
      const total = layers.reduce((sum, layer, k) => sum + (layer.solidArea ? bases[k] : 0), 0);
      out.push({ bases, total });
      return;
    }
    for (const base of layers[index].tiers) walk(index + 1, [...bases, base]);
  };
  walk(0, []);
  return out;
}

export function evaluate(order, layers, pick) {
  const { width, height } = layers[0], n = width * height;
  const surfaces = surfacesOf(layers, pick.bases);
  const top = new Float64Array(n).fill(-Infinity);
  for (let k = 0; k < layers.length; k++) {
    for (let i = 0; i < n; i++) {
      if (layers[k].mask[i] && surfaces[k][i] > top[i]) top[i] = surfaces[k][i];
    }
  }
  let contact = 0, rejected = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (order.contact.zone && !inside(order.contact.zone, x, y)) continue;
      const i = y * width + x, heights = [];
      for (let k = 0; k < layers.length; k++) if (layers[k].mask[i]) heights.push(surfaces[k][i]);
      if (heights.length < 2) continue;
      let touching = false;
      for (let a = 0; a < heights.length && !touching; a++) {
        for (let b = a + 1; b < heights.length; b++) {
          if (Math.abs(heights[a] - heights[b]) <= order.contact.maxGap) { touching = true; break; }
        }
      }
      if (touching) contact++;
      else rejected++;
    }
  }
  return { pick, surfaces, top, contact, rejected };
}

// Cells that show a layer: real stock reaching the visible top plane, allowed
// by the layer's own permit table and by every work-order region covering it.
export function showsOf(order, layers, result) {
  const width = layers[0].width;
  return layers.map(layer => {
    const flags = new Uint8Array(layer.width * layer.height), info = { flags, area: 0 };
    for (let i = 0; i < flags.length; i++) {
      if (!layer.mask[i] || !layer.allowed[i]) continue;
      if (result.surfaces[layer.index][i] < result.top[i] - order.surface.sameHeight) continue;
      const x = i % width, y = Math.floor(i / width);
      const region = order.regions.find(rect => inside(rect, x, y));
      if (region && !region.materials.includes(layer.id)) continue;
      flags[i] = 1;
      info.area++;
    }
    return info;
  });
}

export function admissible(order, layers, result, shows) {
  if (result.contact < order.contact.minArea) return false;
  for (let k = 0; k < layers.length; k++) {
    if (!layers[k].allowTop && shows[k].area > 0) return false;
  }
  const width = layers[0].width;
  for (let i = 0; i < result.top.length; i++) {
    if (result.top[i] === -Infinity) continue;
    for (let k = 0; k < layers.length; k++) {
      if (!layers[k].mask[i]) continue;
      if (result.surfaces[k][i] < result.top[i] - order.surface.sameHeight) continue;
      if (!layers[k].allowTop || !layers[k].allowed[i]) return false;
      const x = i % width, y = Math.floor(i / width);
      const region = order.regions.find(rect => inside(rect, x, y));
      if (region && !region.materials.includes(layers[k].id)) return false;
    }
  }
  return true;
}

export function choose(order, layers) {
  let best = null;
  for (const pick of combinations(layers)) {
    const result = evaluate(order, layers, pick);
    const shows = showsOf(order, layers, result);
    if (!admissible(order, layers, result, shows)) continue;
    if (!best || pick.total < best.pick.total) best = { ...result, shows };
  }
  return best;
}
