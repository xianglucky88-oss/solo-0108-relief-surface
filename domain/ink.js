import {distance3, dot} from './vec3.js';

// 落笔：中心命中才可从其归属面落笔。返回本次新着墨的面编号（已着墨的面不重复计）。
// 墨只在笔头覆盖范围内沿实体面连续传播：
//  - 笔头到落点的作用半径按三维直线距离；
//  - 跨面须有正长度的共边位于覆盖范围内；
//  - 两面朝上法线夹角须在限制内。
export function applyStroke(mesh, seedFaceId, tip, radius, creaseDegrees) {
  if (!Number.isInteger(seedFaceId) || !mesh.triangles[seedFaceId]) return [];
  const cosLimit = Math.cos(creaseDegrees * Math.PI / 180);
  const inked = new Set();
  const queue = [];
  const seed = mesh.triangles[seedFaceId];
  if (distance3(tip, seed.center) > radius) return [];
  seed.ink = true; inked.add(seedFaceId); queue.push(seedFaceId);
  while (queue.length) {
    const id = queue.shift();
    const face = mesh.triangles[id];
    for (const link of mesh.neighbors.get(id)) {
      const other = mesh.triangles[link.face];
      if (inked.has(other.id)) continue;
      const edgeMid = mesh.edgePoints.get(link.edge);
      if (mesh.edgeLength(link.edge) <= 0) continue;            // 共边须有正长度
      if (distance3(tip, edgeMid) > radius) continue;           // 共边位于笔头覆盖范围内
      if (distance3(tip, other.center) > radius) continue;      // 落点本身也须在覆盖内
      if (dot(face.normal, other.normal) < cosLimit) continue;  // 朝上法线夹角在限内
      other.ink = true; inked.add(other.id); queue.push(other.id);
    }
  }
  return [...inked];
}

export function clearInk(mesh) {
  for (const face of mesh.triangles) face.ink = false;
}

export function inkedFaces(mesh) {
  return mesh.triangles.filter(face => face.ink).map(face => face.id);
}

export function restoreInk(mesh, ids) {
  clearInk(mesh);
  for (const id of ids) if (mesh.triangles[id]) mesh.triangles[id].ink = true;
}
