import {normalize, cross, sub, add, scale, dot} from './vec3.js';

// 正交相机：view 为视线来向（看向原点），画布右轴与上轴与视线垂直且互相正交。
export function frame(view, rightHint = [1, 0, 0]) {
  const forward = normalize(scale(view, -1)); // 实际前进方向
  let right = sub(rightHint, scale(forward, dot(rightHint, forward)));
  if (Math.hypot(right[0], right[1], right[2]) < 1e-9) right = [0, 1, 0];
  right = normalize(right);
  const up = normalize(cross(right, forward));
  return {view: normalize(view), forward, right, up};
}

// 由方位角/仰角给出世界光向与视线（同一约定）。
export function direction(azimuth, elevation) {
  const a = azimuth * Math.PI / 180, b = elevation * Math.PI / 180;
  return normalize([Math.cos(a) * Math.cos(b), Math.sin(a) * Math.cos(b), Math.sin(b)]);
}

// 把网格包络投影到画布，求等比适配的像素变换：画布横轴向右。
export function fit(mesh, camera, margin = 12) {
  const points = mesh.vertices;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of points) {
    const x = dot(p, camera.right), y = dot(p, camera.up);
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  return {bounds: [minX, maxX, minY, maxY], margin,
    worldWidth: maxX - minX, worldHeight: maxY - minY};
}

// 画布尺寸与世界到像素的映射。
export function viewport(fit, targetWidth = 640) {
  const span = fit.worldWidth || 1;
  const pxPerMm = targetWidth / span;
  const width = Math.max(2, Math.ceil(span * pxPerMm + fit.margin * 2));
  const height = Math.max(2, Math.ceil(fit.worldHeight * pxPerMm + fit.margin * 2));
  const [minX, , , maxY] = fit.bounds;
  return {width, height, pxPerMm, margin: fit.margin, bounds: fit.bounds,
    toPixel: (p, camera) => [fit.margin + (dot(p, camera.right) - minX) * pxPerMm,
      fit.margin + (maxY - dot(p, camera.up)) * pxPerMm],
    toCanvas: (worldX, worldY) => [fit.margin + (worldX - minX) * pxPerMm,
      fit.margin + (maxY - worldY) * pxPerMm],
    toWorld: (px, py) => [minX + (px - fit.margin) / pxPerMm,
      maxY - (py - fit.margin) / pxPerMm]};
}

// 屏幕像素坐标 → 正交视线射线（沿 forward 穿过该画布点）。
// 原点取在网格包围球外紧邻处：正交投影下拾取结果与远距离原点相同，但避免大坐标损失与超长 DDA。
export function rayAt(camera, screen, port, bounds) {
  const [wx, wy] = port.toWorld(screen[0], screen[1]);
  const anchor = add(scale(camera.right, wx), scale(camera.up, wy));
  let back = 1;
  if (bounds) {
    const radius = Math.hypot(bounds.size[0], bounds.size[1], bounds.size[2]) / 2;
    back = radius + Math.max(radius, 1) * 0.05 + 1;
  }
  return {origin: add(anchor, scale(camera.forward, -back)), direction: camera.forward};
}

// 网格在世界空间的包围盒尺寸（X、Y、Z），用于把射线原点放在紧邻包围球外。
export function meshBounds(mesh) {
  let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of mesh.vertices) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); }
  return {min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
    center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2]};
}
