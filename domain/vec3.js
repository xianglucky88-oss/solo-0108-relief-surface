// 三维向量工具：世界坐标 X 右、Y 沿世界纵轴（行号为其负向）、Z 朝上。
export function v3(x = 0, y = 0, z = 0) { return [x, y, z]; }
export function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
export function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
export function scale(a, k) { return [a[0] * k, a[1] * k, a[2] * k]; }
export function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
export function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
export function length3(a) { return Math.hypot(a[0], a[1], a[2]); }
export function normalize(a) {
  const n = length3(a);
  return n > 1e-12 ? [a[0] / n, a[1] / n, a[2] / n] : [0, 0, 1];
}
export function distance3(a, b) { return length3(sub(a, b)); }
export function centroid(points) {
  const sum = points.reduce((acc, p) => add(acc, p), v3());
  return scale(sum, 1 / points.length);
}
