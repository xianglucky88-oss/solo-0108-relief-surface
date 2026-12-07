import {castFaceId, makeRayContext} from './raycast.js';
import {meshBounds} from './camera.js';
import {dot} from './vec3.js';

const INK_COLOR = [28, 26, 34];

// 朝上物理面法线着色：环境项 + 兰伯特；着墨子样用固定墨色（换灯不影响）。
function shade(face, light) {
  const lambert = 0.27 + 0.73 * Math.max(0, dot(face.normal, light));
  return [231 * lambert, 174 * lambert, 105 * lambert];
}

// 几何缓存：每像素记录命中子样数与命中面编号（墨不改覆盖和拾取，几何不随墨/灯变化）。
export function buildGeometry(mesh, camera, port, samples) {
  const {width, height} = port;
  const bounds = meshBounds(mesh);
  const back = Math.hypot(bounds.size[0], bounds.size[1], bounds.size[2]) / 2
    + Math.max(Math.hypot(bounds.size[0], bounds.size[1], bounds.size[2]) / 2, 1) * 0.05 + 1;
  const [rx, ry, rz] = camera.right, [ux, uy, uz] = camera.up, [fx, fy, fz] = camera.forward;
  const bx = fx * -back, by = fy * -back, bz = fz * -back; // 原点相对画布锚点的后移量
  const ctx = makeRayContext(mesh, fx, fy, fz);            // 同帧平行射线共享 DDA 量
  const hits = new Int32Array(width * height);                 // 命中子样数
  const faceIds = new Int32Array(width * height * samples * samples);
  faceIds.fill(-1);
  const step = 1 / samples;
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const pixelIndex = py * width + px;
      let n = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const [wx, wy] = port.toWorld(px + (sx + 0.5) * step, py + (sy + 0.5) * step);
          // 正交射线原点 = 右轴*wx + 上轴*wy + 前进轴*(-back)，全标量、无对象分配。
          const ox = rx * wx + ux * wy + bx;
          const oy = ry * wx + uy * wy + by;
          const oz = rz * wx + uz * wy + bz;
          const id = castFaceId(mesh, ox, oy, oz, fx, fy, fz, ctx);
          if (id >= 0) { faceIds[pixelIndex * samples * samples + n] = id; n++; }
        }
      }
      hits[pixelIndex] = n;
    }
  }
  return {width, height, samples, total: samples * samples, hits, faceIds, version: 0};
}

// 仅着色：命中率给透明度，命中子样按当前墨/灯状态着色后均色。墨或灯变化时只跑这里。
export function shadeGeometry(mesh, geometry, light) {
  const {width, height, total, hits, faceIds, samples} = geometry;
  const out = new Uint8ClampedArray(width * height * 4);
  for (let pixelIndex = 0; pixelIndex < width * height; pixelIndex++) {
    const n = hits[pixelIndex];
    if (!n) continue;
    let r = 0, g = 0, b = 0;
    const base = pixelIndex * total;
    for (let k = 0; k < n; k++) {
      const face = mesh.triangles[faceIds[base + k]];
      const color = face.ink ? INK_COLOR : shade(face, light);
      r += color[0]; g += color[1]; b += color[2];
    }
    const i = pixelIndex * 4;
    out[i] = r / n; out[i + 1] = g / n; out[i + 2] = b / n;
    out[i + 3] = Math.round(255 * n / total);
  }
  return {width, height, data: out};
}

// 一次性渲染（测试/简单场景用）：先建几何再着色。
export function renderOblique(mesh, camera, port, light, samples = 4) {
  return shadeGeometry(mesh, buildGeometry(mesh, camera, port, samples), light);
}

// 正视（沿 -Z 向下看）墨记覆盖：命中即不透明，用于在原浮雕正视上叠墨，不改变原拾取。
export function renderInkTop(mesh) {
  const w = mesh.width, h = mesh.height;
  const out = new Uint8ClampedArray(w * h * 4);
  for (const face of mesh.triangles) {
    if (!face.ink) continue;
    const [col, row] = face.cell;
    for (const [dx, dy] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      const x = col + dx, y = row + dy;
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const i = (y * w + x) * 4;
      out[i] = INK_COLOR[0]; out[i + 1] = INK_COLOR[1]; out[i + 2] = INK_COLOR[2]; out[i + 3] = 255;
    }
  }
  return {width: w, height: h, data: out};
}
