import {sub, cross, dot, scale, add} from './vec3.js';
import {rayAt, meshBounds} from './camera.js';

// 通用 Möller–Trumbore（暴力基准与小网格用），双面命中，返回 t 或 null。
function intersectTriangle(ray, mesh, face) {
  const [a, b, c] = face.verts.map(i => mesh.vertices[i]);
  const e1 = sub(b, a), e2 = sub(c, a);
  const p = cross(ray.direction, e2);
  const det = dot(e1, p);
  if (Math.abs(det) < 1e-12) return null;
  const inv = 1 / det;
  const tv = sub(ray.origin, a);
  const u = dot(tv, p) * inv;
  if (u < -1e-9 || u > 1 + 1e-9) return null;
  const q = cross(tv, e1);
  const v = dot(ray.direction, q) * inv;
  if (v < -1e-9 || u + v > 1 + 1e-9) return null;
  const t = dot(e2, q) * inv;
  return t > 1e-9 ? t : null;
}

function better(t, id, best) {
  return best.t < 0 || t < best.t - 1e-9 || (Math.abs(t - best.t) <= 1e-9 && id < best.id);
}

export function castRayBrute(ray, mesh) {
  const best = {t: -1, id: -1};
  for (const face of mesh.triangles) {
    const t = intersectTriangle(ray, mesh, face);
    if (t !== null && better(t, face.id, best)) { best.t = t; best.id = face.id; }
  }
  if (best.id < 0) return null;
  const face = mesh.triangles[best.id];
  return {t: best.t, face, point: add(ray.origin, scale(ray.direction, best.t))};
}

// 高度场专用标量投射：零分配，按格 (col,row) 直接索引顶点与两个三角。
// 顶点编号 vid=row*w+col；格 (col,row) 两面 id = 2*(row*(w-1)+col)+order（0 含右上，1 含左下）。
export function castRay(ray, mesh) {
  const id = castFaceId(mesh, ray.origin[0], ray.origin[1], ray.origin[2],
    ray.direction[0], ray.direction[1], ray.direction[2]);
  if (id < 0) return null;
  const face = mesh.triangles[id];
  const t = pointT(ray, face, mesh);
  return {t, face, point: add(ray.origin, scale(ray.direction, t))};
}

// 预计算与射线方向、网格相关、可在同帧所有平行射线间复用的 DDA 量（消除逐射线除法）。
export function makeRayContext(mesh, dx, dy, dz) {
  const pitch = mesh.pitch;
  const parallelX = Math.abs(dx) < 1e-15, parallelY = Math.abs(dy) < 1e-15;
  return {
    dx, dy, dz,
    invPitch: 1 / pitch,
    invDx: parallelX ? 0 : 1 / dx,
    invDy: parallelY ? 0 : 1 / dy,
    parallelX, parallelY,
    stepX: dx > 0 ? 1 : -1,
    stepY: dy > 0 ? -1 : 1,
    tDeltaX: parallelX ? Infinity : pitch / Math.abs(dx),
    tDeltaY: parallelY ? Infinity : pitch / Math.abs(dy),
    zFloor: Math.min(0, mesh.zFloor) - 1e-6
  };
}

// 仅返回命中面 id（-1 表示未命中），无任何对象/数组分配，供批量渲染热路径调用。
export function castFaceId(mesh, ox, oy, oz, dx, dy, dz, ctx) {
  const w = mesh.width, pitch = mesh.pitch;
  const cx = mesh.cellsX, cy = mesh.cellsY;
  const V = mesh.vertices;
  const c = ctx || makeRayContext(mesh, dx, dy, dz);

  // ---- XY slab，求射线在格面矩形内的参数区间 ----
  let tLo = -Infinity, tHi = Infinity;
  if (c.parallelX) { if (ox < -1e-9 || ox > cx * pitch + 1e-9) return -1; }
  else {
    let t1 = (0 - ox) * c.invDx, t2 = (cx * pitch - ox) * c.invDx;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tLo = Math.max(tLo, t1); tHi = Math.min(tHi, t2);
  }
  if (c.parallelY) { if (oy < -1e-9 || oy > cy * pitch + 1e-9) return -1; }
  else {
    let t1 = (0 - oy) * c.invDy, t2 = (cy * pitch - oy) * c.invDy;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tLo = Math.max(tLo, t1); tHi = Math.min(tHi, t2);
  }
  if (tHi < 1e-9 || tLo > tHi + 1e-9) return -1;
  const t0 = Math.max(tLo, 0);

  // 起步格（带边界钳制）。
  let col = Math.floor((ox + dx * t0) * c.invPitch);
  let row = Math.floor((cy * pitch - (oy + dy * t0)) * c.invPitch);
  if (col < 0) col = 0; else if (col >= cx) col = cx - 1;
  if (row < 0) row = 0; else if (row >= cy) row = cy - 1;

  const stepX = c.stepX, stepY = c.stepY, tDeltaX = c.tDeltaX, tDeltaY = c.tDeltaY;
  const bX = dx > 0 ? (col + 1) * pitch : col * pitch;
  const bY = dy > 0 ? (cy - row) * pitch : (cy - 1 - row) * pitch;
  let tMaxX = c.parallelX ? Infinity : (bX - ox) * c.invDx;
  let tMaxY = c.parallelY ? Infinity : (bY - oy) * c.invDy;

  let guard = cx + cy + 2;
  let tEnterCell = t0; // 当前格的进入参数
  while (guard-- > 0) {
    // 深度早停：射线进入当前格时已低于高度场下界且继续下行，则本格及后续格均不可能命中。
    if (dz < 0 && oz + dz * tEnterCell < c.zFloor) return -1;
    const tl = row * w + col, tr = tl + 1, br = tl + w + 1, bl = tl + w;
    const baseId = 2 * (row * cx + col);
    const x0 = col * pitch, x1 = (col + 1) * pitch;
    const yLow = (cy - 1 - row) * pitch, yHigh = (cy - row) * pitch;
    // 仅接受落在当前格 XY 范围内的相交；记录是否触及边界（共边/共点需邻域裁决）。
    let cellT = -1, cellId = -1, onBoundary = false;
    for (let k = 0; k < 2; k++) {
      const id = baseId + k;
      const tt = k === 0 ? triHit(V, tl, tr, br, ox, oy, oz, dx, dy, dz)
                         : triHit(V, tl, br, bl, ox, oy, oz, dx, dy, dz);
      if (tt < 0) continue;
      const hx = ox + dx * tt, hy = oy + dy * tt;
      if (hx < x0 - 1e-9 || hx > x1 + 1e-9 || hy < yLow - 1e-9 || hy > yHigh + 1e-9) continue;
      if (cellT < 0 || tt < cellT - 1e-9 || (Math.abs(tt - cellT) <= 1e-9 && id < cellId)) {
        cellT = tt; cellId = id;
        onBoundary = Math.abs(hx - x0) <= 1e-9 || Math.abs(hx - x1) <= 1e-9 ||
                     Math.abs(hy - yLow) <= 1e-9 || Math.abs(hy - yHigh) <= 1e-9;
      }
    }
    if (cellId >= 0) {
      let finalT = cellT, finalId = cellId;
      if (onBoundary) {
        // 仅共边/共点情况做 3×3 邻域全局裁决；内部命中无歧义，零额外开销。
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (!dc && !dr) continue;
            const nc = col + dc, nr = row + dr;
            if (nc < 0 || nc >= cx || nr < 0 || nr >= cy) continue;
            const ntl = nr * w + nc, ntr = ntl + 1, nbr = ntl + w + 1, nbl = ntl + w;
            const nid = 2 * (nr * cx + nc);
            for (let k = 0; k < 2; k++) {
              const tt = k === 0 ? triHit(V, ntl, ntr, nbr, ox, oy, oz, dx, dy, dz)
                                 : triHit(V, ntl, nbr, nbl, ox, oy, oz, dx, dy, dz);
              if (tt > 0 && (tt < finalT - 1e-9 || (Math.abs(tt - finalT) <= 1e-9 && nid + k < finalId))) {
                finalT = tt; finalId = nid + k;
              }
            }
          }
        }
      }
      return finalId;
    }
    // 先检测当前格，再步进；越出格面矩形即终止（边界格已在本轮检测）。
    if (tMaxX < tMaxY) { col += stepX; tEnterCell = tMaxX; tMaxX += tDeltaX; }
    else { row += stepY; tEnterCell = tMaxY; tMaxY += tDeltaY; }
    if (col < 0 || col >= cx || row < 0 || row >= cy) return -1;
  }
  return -1;
}

// 求射线与指定面的参数 t（castRay 需要落点时才调用，渲染热路径不用）。
function pointT(ray, face, mesh) {
  const [a, b, c] = face.verts.map(i => mesh.vertices[i]);
  const e1 = sub(b, a), e2 = sub(c, a);
  const p = cross(ray.direction, e2);
  const det = dot(e1, p);
  const tv = sub(ray.origin, a);
  const q = cross(tv, e1);
  return dot(e2, q) / det;
}

// 模块级 Möller–Trumbore 标量实现（双面），返回 t 或 -1。
function triHit(V, ia, ib, ic, ox, oy, oz, dx, dy, dz) {
  const a = V[ia], b = V[ib], c = V[ic];
  const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
  const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
  const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-12) return -1;
  const inv = 1 / det;
  const tvx = ox - a[0], tvy = oy - a[1], tvz = oz - a[2];
  const u = (tvx * px + tvy * py + tvz * pz) * inv;
  if (u < -1e-9 || u > 1 + 1e-9) return -1;
  const qx = tvy * e1z - tvz * e1y, qy = tvz * e1x - tvx * e1z, qz = tvx * e1y - tvy * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * inv;
  if (v < -1e-9 || u + v > 1 + 1e-9) return -1;
  const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
  return t > 1e-9 ? t : -1;
}

// 独立查中心首面的身份、高度、深度；中心未命中返回 null（不可从归属面落笔）。
export function centerHit(mesh, camera, port) {
  const screen = [(port.width - 1) / 2, (port.height - 1) / 2];
  const hit = castRay(rayAt(camera, screen, port, meshBounds(mesh)), mesh);
  if (!hit) return null;
  return {faceId: hit.face.id, height: hit.face.center[2], depth: hit.face.center[2],
    cell: hit.face.cell, triangle: hit.face.order, point: hit.point};
}
