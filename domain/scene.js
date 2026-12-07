import {buildMesh} from './mesh.js';
import {frame, fit, viewport, direction, rayAt, meshBounds} from './camera.js';
import {castRay, centerHit} from './raycast.js';

// 上方正交视线：沿世界 -Z 向下看；画布右轴 +X，上轴 +Y（与视线垂直的正交画布轴）。
export function topCamera() {
  return frame([0, 0, 1], [1, 0, 0]);
}

// 斜视相机：视线来自方位/仰角；横轴向右（右轴提示取 +X 在视平面上的投影）。
export function obliqueCamera(order) {
  return frame(direction(order.viewAzimuth, order.viewElevation), [1, 0, 0]);
}

// 正视视口：世界 X∈[0,(w-1)pitch]、Y∈[0,(h-1)pitch]，与原像素 1:1。
function topViewport(mesh) {
  const w = mesh.width, h = mesh.height, pitch = mesh.pitch;
  const pxPerMm = 1 / pitch; // 一格一像素
  return {width: w, height: h, pxPerMm,
    toWorld: (px, py) => [px * pitch, (h - 1 - py) * pitch]};
}

export function makeScene(result, order) {
  const mesh = buildMesh(result, order.pitch);
  const oblique = obliqueCamera(order);
  const port = viewport(fit(mesh, oblique), order.width);
  const top = topCamera();
  const topPort = topViewport(mesh);
  const bounds = meshBounds(mesh);
  return {
    mesh, order, oblique, port, top, topPort, bounds,
    light: direction(order.azimuth, order.elevation),
    // 斜视屏幕坐标拾取：换相机仍照常遮挡，返回首面与三维落点。
    pickOblique(px, py) {
      const hit = castRay(rayAt(oblique, [px, py], port, bounds), mesh);
      return hit ? {face: hit.face, point: hit.point} : null;
    },
    // 正视拾取：沿 -Z 正交穿像素中心，取该像素所属首面（墨不改拾取）。
    pickTop(px, py) {
      const hit = castRay(rayAt(top, [px + 0.5, py + 0.5], topPort, bounds), mesh);
      return hit ? {face: hit.face, point: hit.point} : null;
    },
    center() { return centerHit(mesh, oblique, port); }
  };
}
