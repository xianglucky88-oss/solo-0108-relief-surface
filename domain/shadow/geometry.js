// 硬影几何：沿行/列/对角格线的严格挡光判定、物理格距法线、落影与斜光稿渲染。
//
// 离散观测模型（与工单契约一致，全部在定点整数空间比较）：
//   对格心 p=(r,c)，沿“朝向光源”的步长 step 逐跳 k=1,2,... 找轮廓内实格 q；
//   光线在 q 处相对 p 柱顶的高度为 h[p] + k*rise；
//   仅当 h[q] 严格高于该光线（h[q] > h[p] + k*rise）时 q 挡光；
//   任一候选挡光 => p 判影；全部不挡 => p 判亮。未判格只要在轮廓内照样当挡光柱。

import {LABEL_CODE, LIT, SHADOW, UNKNOWN, fromFixed} from './contract.js';
import {vector, lighting} from '../light.js';

// 沿来向的候选挡光格（仅返回轮廓内实格；k 为索引跳数）。
export function traceBlockers(order, light, r, c) {
  const {rows, cols, inside} = order;
  const {dr, dc} = light.step;
  const out = [];
  let k = 0;
  for (;;) {
    k += 1;
    const rr = r + dr * k;
    const cc = c + dc * k;
    if (rr < 0 || rr >= rows || cc < 0 || cc >= cols) break;
    const id = rr * cols + cc;
    if (inside[id]) out.push({id, r: rr, c: cc, k});
  }
  return out;
}

// 单个格心在给定高度场（定点整数）下的严格标签。
export function labelAtScaled(model, order, light, r, c) {
  const p = r * order.cols + c;
  const hp = model[p];
  for (const b of traceBlockers(order, light, r, c)) {
    const ray = hp + b.k * light.riseScaled;
    if (model[b.id] > ray) return SHADOW;
  }
  return LIT;
}

// 整张网格的标签（返回 Int8Array，取值 LABEL_CODE）。
export function simulateLabelsScaled(model, order, light) {
  const {rows, cols} = order;
  const out = new Int8Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      out[r * cols + c] = LABEL_CODE[labelAtScaled(model, order, light, r, c)];
    }
  }
  return out;
}

export function codeToLabel(code) {
  return code === LABEL_CODE[SHADOW] ? SHADOW : code === LABEL_CODE[LIT] ? LIT : UNKNOWN;
}

// 把定点整数高度场转成 mm 浮点高度数组。
export function heightsMm(model, order) {
  return Float64Array.from(model, v => fromFixed(v, order.scale, order.digits));
}

// 按物理横纵格距重算高场梯度与切线空间法线（沿用 domain/normals.js 的编码约定：
// n = normalize([-∂h/∂x, +∂h/∂y, 1])，图像 y 向下，z 为高度）。
// 内部格心用中心差分（除以 2*dx / 2*dy），边界用单侧差分。
export function physicalNormals(hMm, rows, cols, dxMm, dyMm) {
  const normals = new Float32Array(rows * cols * 3);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const id = r * cols + c;
      let gx;
      if (cols === 1) gx = 0;
      else if (c === 0) gx = (hMm[id + 1] - hMm[id]) / dxMm;
      else if (c === cols - 1) gx = (hMm[id] - hMm[id - 1]) / dxMm;
      else gx = (hMm[id + 1] - hMm[id - 1]) / (2 * dxMm);

      let gy;
      if (rows === 1) gy = 0;
      else if (r === 0) gy = (hMm[id + cols] - hMm[id]) / dyMm;
      else if (r === rows - 1) gy = (hMm[id] - hMm[id - cols]) / dyMm;
      else gy = (hMm[id + cols] - hMm[id - cols]) / (2 * dyMm);

      const nx = -gx, ny = gy, nz = 1;
      const len = Math.hypot(nx, ny, nz) || 1;
      normals[id * 3] = nx / len;
      normals[id * 3 + 1] = ny / len;
      normals[id * 3 + 2] = nz / len;
    }
  }
  return normals;
}

// 网格八向灯 -> 既有 light.vector 约定下的方位角/仰角（度）。
// 物理水平步向量 U=(dc*dx, dr*dy)（x 向右、y 向下），每跳光线升高 riseMm，
// 故 tan(仰角) = riseMm / |U|，方位角 = atan2(Uy, Ux)。
export function gridLightAngles(light, order) {
  if (light.az != null && light.el != null) return {azimuth: ((light.az % 360) + 360) % 360, elevation: light.el};
  const {dr, dc} = light.step;
  const ux = dc * order.dxMm;
  const uy = dr * order.dyMm;
  const hop = Math.hypot(ux, uy) || 1;
  const elevation = Math.atan2(light.riseMm, hop) * 180 / Math.PI;
  const azimuth = ((Math.atan2(uy, ux) * 180) / Math.PI + 360) % 360;
  return {azimuth, elevation};
}

export function lightVectorFor(light, order) {
  const {azimuth, elevation} = gridLightAngles(light, order);
  return {vec: vector(azimuth, elevation), azimuth, elevation};
}

const EPS_MM = 1e-9;
function strictAbove(top, ray) {
  const eps = EPS_MM * Math.max(1, Math.abs(top), Math.abs(ray));
  return top > ray + eps;
}

// 物理落影掩码（格心级）。对行/列/对角灯，逐跳在柱顶中心比较，
// 与定点观测规则等价，只是全程使用 mm 物理量；对任意方位角灯，
// 用不超过半格的步长沿光线推进、按所在格柱顶判挡（视觉真实落影）。
export function physicalShadowMask(hMm, order, light) {
  const {rows, cols, dxMm, dyMm, inside} = order;
  const mask = new Uint8Array(rows * cols);
  if (light.step) {
    // 网格对齐方向：精确逐跳。
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const p = r * cols + c;
        const hp = hMm[p];
        let shadow = false;
        for (const b of traceBlockers(order, light, r, c)) {
          const ray = hp + b.k * light.riseMm;
          if (inside[b.id] && strictAbove(hMm[b.id], ray)) { shadow = true; break; }
        }
        mask[p] = shadow ? 1 : 0;
      }
    }
    return mask;
  }
  // 任意方位/仰角：物理光线步进。
  const {azimuth, elevation} = gridLightAngles(light, order);
  const a = azimuth * Math.PI / 180;
  const ux = Math.cos(a), uy = Math.sin(a);
  const slope = Math.tan(elevation * Math.PI / 180); // 每 mm 水平距离的 z 升高（朝向光源）
  const step = Math.min(dxMm, dyMm) / 4;
  const maxDist = Math.hypot(cols * dxMm, rows * dyMm) * 1.2;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const p = r * cols + c;
      const px = c * dxMm, py = r * dyMm, pz = hMm[p];
      let shadow = false;
      for (let t = step; t <= maxDist; t += step) {
        const x = px + ux * t, y = py + uy * t, z = pz + slope * t;
        const cc = Math.round(x / dxMm);
        const rr = Math.round(y / dyMm);
        if (rr < 0 || rr >= rows || cc < 0 || cc >= cols) continue;
        const bid = rr * cols + cc;
        if (inside[bid] && strictAbove(hMm[bid], z)) { shadow = true; break; }
      }
      mask[p] = shadow ? 1 : 0;
    }
  }
  return mask;
}

function blend(base, factor) {
  return [Math.min(255, base[0] * factor), Math.min(255, base[1] * factor), Math.min(255, base[2] * factor)];
}

// 渲染斜光稿 RGBA 图像（按 cellPx 最近邻放大，可带格线）。
// 颜色沿用 domain/preview.js 的暖浮雕配色与 0.27 环境项；落影格压暗。
export function renderDraft({hMm, normals, order, light, shadowMask, cellPx = order.cellPx ?? 24, gridLines = true}) {
  const {rows, cols, inside} = order;
  const W = cols * cellPx, H = rows * cellPx;
  const data = new Uint8ClampedArray(W * H * 4);
  const {vec} = lightVectorFor(light, order);
  const shadow = shadowMask ?? physicalShadowMask(hMm, order, light);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const id = r * cols + c;
      let rgb;
      if (!inside[id]) {
        rgb = [35, 39, 43]; // 轮廓外背景，与既有 preview 一致
      } else {
        const n = normals.subarray(id * 3, id * 3 + 3);
        const shade = lighting(n, vec);
        rgb = [231 * shade, 174 * shade, 105 * shade];
        if (shadow[id]) rgb = blend(rgb, 0.30).map((v, i) => v + [18, 22, 34][i]); // 硬影冷暗
      }
      for (let yy = 0; yy < cellPx; yy++) {
        for (let xx = 0; xx < cellPx; xx++) {
          const x = c * cellPx + xx, y = r * cellPx + yy;
          const i = (y * W + x) * 4;
          data[i] = rgb[0]; data[i + 1] = rgb[1]; data[i + 2] = rgb[2]; data[i + 3] = 255;
        }
      }
    }
  }
  if (gridLines && cellPx >= 6) {
    const line = (x, y) => {
      if (x < 0 || x >= W || y < 0 || y >= H) return;
      const i = (y * W + x) * 4;
      data[i] = Math.round(data[i] * 0.55); data[i + 1] = Math.round(data[i + 1] * 0.55);
      data[i + 2] = Math.round(data[i + 2] * 0.55);
    };
    for (let c = 1; c < cols; c++) for (let y = 0; y < H; y++) line(c * cellPx, y);
    for (let r = 1; r < rows; r++) for (let x = 0; x < W; x++) line(x, r * cellPx);
  }
  return {width: W, height: H, data};
}

// 合法性分类图：稳定亮 / 稳定影 / 其它合法面会变（mixed）。
export const AMBIGUITY_COLORS = {
  stableLit: [232, 180, 105],
  stableShadow: [38, 42, 50],
  mixed: [216, 75, 138],
  outside: [26, 29, 33],
};

export function renderAmbiguityMap(classification, order, cellPx = order.cellPx ?? 24) {
  const {rows, cols, inside} = order;
  const W = cols * cellPx, H = rows * cellPx;
  const data = new Uint8ClampedArray(W * H * 4);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const id = r * cols + c;
      const state = classification[id]?.legal ?? 'mixed';
      const rgb = !inside[id] ? AMBIGUITY_COLORS.outside : AMBIGUITY_COLORS[state] ?? AMBIGUITY_COLORS.mixed;
      for (let yy = 0; yy < cellPx; yy++) for (let xx = 0; xx < cellPx; xx++) {
        const x = c * cellPx + xx, y = r * cellPx + yy;
        const i = (y * W + x) * 4;
        data[i] = rgb[0]; data[i + 1] = rgb[1]; data[i + 2] = rgb[2]; data[i + 3] = 255;
      }
    }
  }
  return {width: W, height: H, data};
}

// 8 位灰度高度图（W×H，单通道），按 heightMaxMm 编码。
export function renderHeightGray(hMm, order) {
  const {rows, cols, heightMaxMm, inside} = order;
  const data = new Uint8Array(rows * cols);
  const scaleMax = heightMaxMm > 0 ? heightMaxMm : 1; // 全零档时高度图恒 0
  for (let id = 0; id < rows * cols; id++) {
    const v = inside[id] ? Math.max(0, hMm[id]) : 0;
    data[id] = Math.max(0, Math.min(255, Math.round(255 * v / scaleMax)));
  }
  return {width: cols, height: rows, data, channels: 1};
}

// 切线空间法线贴图（RGBA，编码与 baking.makeNormals 一致：n*0.5+0.5）；
// 轮廓外统一空白法线 [0,0,1] => (128,128,255,255)。
export function renderNormalMap(normals, order) {
  const {rows, cols, inside} = order;
  const image = {width: cols, height: rows, data: new Uint8ClampedArray(rows * cols * 4)};
  for (let id = 0; id < rows * cols; id++) {
    const o = id * 4;
    if (!inside[id]) {
      image.data[o] = 128; image.data[o + 1] = 128; image.data[o + 2] = 255; image.data[o + 3] = 255;
      continue;
    }
    image.data[o] = Math.round((normals[id * 3] * 0.5 + 0.5) * 255);
    image.data[o + 1] = Math.round((normals[id * 3 + 1] * 0.5 + 0.5) * 255);
    image.data[o + 2] = Math.round((normals[id * 3 + 2] * 0.5 + 0.5) * 255);
    image.data[o + 3] = 255;
  }
  return image;
}
