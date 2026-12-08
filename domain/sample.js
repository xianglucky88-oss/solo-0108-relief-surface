// Sample badge stock: two overlapping transparent sheets plus a work order,
// used by the badge controls to show flush tops, contact and a true wall.
import {rgba} from './raster.js';

function sheet(size, inside) {
  const image = rgba(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) if (inside(x, y)) image.data[(y * size + x) * 4 + 3] = 255;
  }
  return image;
}

export function badge(size = 120) {
  const mid = size / 2, copperR = size * 0.28, silverR = size * 0.25;
  const shift = size * 0.12;
  const copper = sheet(size, (x, y) => Math.hypot(x - (mid - shift), y - mid) < copperR);
  const silver = sheet(size, (x, y) => Math.hypot(x - (mid + shift), y - mid) < silverR);
  const inset = Math.round(size * 0.25), region = Math.round(size * 0.5);
  const order = {
    format: 'badge-workorder/1', unit: 'mm', threshold: 128,
    grid: { width: size, height: size },
    contact: { maxGap: 1.5, minArea: Math.round(size * 0.6), region: { x: inset, y: inset, width: region, height: region } },
    surface: { sameHeight: 1e-6 },
    section: { axis: 'row', at: Math.floor(size / 2), side: 'positive' },
    regions: [{
      x: inset, y: inset, width: region, height: region,
      materials: ['铜', '银'], priority: ['银', '铜']
    }],
    layers: [
      { id: 'Cu', name: '铜', material: '铜', tiers: [2, 4], priority: 1, relief: { width: 3, depth: 1.5 }, color: [196, 142, 86] },
      { id: 'Ag', name: '银', material: '银', tiers: [0, 1.5], priority: 0, relief: { width: 3, depth: 1 }, color: [186, 196, 205] }
    ]
  };
  return { order, sheets: [copper, silver] };
}
