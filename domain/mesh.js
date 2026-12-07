import {cross, normalize, sub, centroid, distance3} from './vec3.js';

// 相邻格心作四边形顶点；四边形沿左上至右下分三角，含右上者优先，缺顶不成面。
// 世界坐标：横轴向右（+X），行号沿世界纵轴负向（+Y 向上，行号越大 Y 越小），Z 为高度。
export function buildMesh(result, pitch) {
  const w = result.width, h = result.height;
  const vertices = new Array(w * h);
  for (let row = 0; row < h; row++) {
    for (let col = 0; col < w; col++) {
      const i = row * w + col;
      vertices[i] = [col * pitch, (h - 1 - row) * pitch, result.heights[i]];
    }
  }
  const vid = (col, row) => row * w + col;
  // 每个完整四边形的两个三角：三角序 0 为含右上顶点者，三角序 1 为含左下顶点者。
  const triangles = [];
  for (let row = 0; row < h - 1; row++) {
    for (let col = 0; col < w - 1; col++) {
      const tl = vid(col, row), tr = vid(col + 1, row), br = vid(col + 1, row + 1), bl = vid(col, row + 1);
      const quad = col + row * (w - 1);
      triangles.push({id: 2 * quad, quad, order: 0, cell: [col, row], verts: [tl, tr, br]}); // 含右上
      triangles.push({id: 2 * quad + 1, quad, order: 1, cell: [col, row], verts: [tl, br, bl]}); // 含左下
    }
  }
  for (const face of triangles) {
    const p = face.verts.map(i => vertices[i]);
    const raw = cross(sub(p[1], p[0]), sub(p[2], p[0]));
    // 双面可见，但着色只采用朝上的物理面法线。
    const up = raw[2] < 0 ? [-raw[0], -raw[1], -raw[2]] : raw;
    face.normal = normalize(up);
    face.center = centroid(p);
    face.ink = false;
  }
  // 共边邻接：跨面须有正长度的共边。共点不构成传播通道。
  const neighbors = new Map(triangles.map(face => [face.id, []]));
  const edgeIndex = new Map();
  const keyOf = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  for (const face of triangles) {
    const [a, b, c] = face.verts;
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const key = keyOf(u, v);
      if (edgeIndex.has(key)) {
        const other = edgeIndex.get(key);
        neighbors.get(face.id).push({face: other, edge: key});
        neighbors.get(other).push({face: face.id, edge: key});
      } else edgeIndex.set(key, face.id);
    }
  }
  // 每条边的中点，供覆盖半径测试（共边须位于笔头覆盖范围内）。
  const edgePoints = new Map();
  for (const key of edgeIndex.keys()) {
    const [u, v] = key.split('|').map(Number);
    edgePoints.set(key, centroid([vertices[u], vertices[v]]));
  }
  // 规则高度场加速结构：格单元 (col,row)（覆盖顶点 (col,row) 到 (col+1,row+1)）→ 两个三角。
  const cellFaces = new Map();
  for (const face of triangles) {
    const [col, row] = face.cell;
    const key = row * (w - 1) + col;
    if (!cellFaces.has(key)) cellFaces.set(key, []);
    cellFaces.get(key).push(face.id);
  }
  const cellsX = w - 1, cellsY = h - 1;
  // 高度场竖直包络，供射线深度早停使用。
  let zFloor = Infinity, zCeil = -Infinity;
  for (const p of vertices) { zFloor = Math.min(zFloor, p[2]); zCeil = Math.max(zCeil, p[2]); }
  const cellAt = (x, y) => {
    // 对恰好落在边界上的浮点误差钳制到合法格。
    const col = Math.max(0, Math.min(cellsX - 1, Math.floor(x / pitch)));
    const row = Math.max(0, Math.min(cellsY - 1, Math.floor(((h - 1) * pitch - y) / pitch)));
    return (x >= -1e-9 && x <= cellsX * pitch + 1e-9 &&
      y >= -1e-9 && y <= cellsY * pitch + 1e-9) ? [col, row] : null;
  };
  const facesAtCell = (col, row) =>
    (col >= 0 && col < cellsX && row >= 0 && row < cellsY)
      ? cellFaces.get(row * cellsX + col) : null;
  return {pitch, width: w, height: h, vertices, triangles, neighbors, edgePoints,
    cellsX, cellsY, zFloor, zCeil, cellAt, facesAtCell,
    edgeLength: key => {
      const [u, v] = key.split('|').map(Number);
      return distance3(vertices[u], vertices[v]);
    }};
}

// 独立查中心首面的身份、高度、深度。身份为原行列与三角序的可复现编号。
export function faceIdentity(mesh, face) {
  const [col, row] = face.cell;
  return {face: face.id, quad: face.quad, column: col, row, triangle: face.order,
    height: face.center[2], depth: face.center[2]};
}
