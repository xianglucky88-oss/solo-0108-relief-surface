import {inspect, section} from './badge.js';
import {sectionLight} from './workorder.js';

// Readable record of the composed badge: shared grid, chosen bases in mm,
// counted contact area, per-layer exposure and flush checks, and the section
// line the product can be re-shaded along.
export function badgeReport(result) {
  const layers = inspect(result);
  let count = 0;
  for (let i = 0; i < result.coverage.length; i++) count += result.coverage[i];
  return {
    format: 'badge-relief/1',
    unit: 'mm',
    dimensions: [result.width, result.height],
    threshold: result.order.threshold,
    bases: result.layers.map(layer => ({ id: layer.id, material: layer.material, base: result.bases[layer.index] })),
    totalBase: result.totalBase,
    contact: { counted: result.contact, minimum: result.order.contact.minArea, maxGap: result.order.contact.maxGap },
    coverage: count,
    layers,
    walls: result.walls.length,
    section: { ...result.order.section, sideLight: sectionLight(result.order) },
    heightEncoding: `255 表示 ${Number(result.scale.toFixed(3))} 毫米`,
    axes: ['+X 右', '+Y 上', '+Z 朝外']
  };
}

// The section profile as its own downloadable record, one sample per cell.
export function profileReport(result, at) {
  const data = section(result, at);
  return {
    format: 'badge-section/1', unit: 'mm', axis: data.axis, at: data.at,
    samples: data.samples.map(sample => ({
      x: sample.x, y: sample.y,
      height: sample.height == null ? null : Number(sample.height.toFixed(3)),
      material: sample.owner,
      normal: sample.normal.map(value => Number(value.toFixed(4)))
    }))
  };
}
