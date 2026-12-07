// 圆周浮雕底图生成：把“圆周浮雕”铺成可烘焙的环绕长条 RGBA。
//
// 输入网格为 N 列（周向，末列与首列相邻）× M 行（轴向，行距 dy）。
// 生成器直接在工单刻度坐标 (u 格边格, v 行格) 上构图，再经
// scaleToTextureU 的逆映射落到光栅像素——安装角与方向由此保留，
// 后续 bake() 仍走起棱工坊同一套 阈值→有符号距离→剖面高度→法线 流程，
// 所以切分方案读取的是“实收曲面”，而不是另造的理想面。

import {rgba} from './raster.js';
import {TAU, resolveScale, textureToScaleU} from './hoop-grid.js';

const RELIEF_COLOR = [228, 183, 127, 255];

function periodicDU(u, center, n) {
  const d = Math.abs(u - center);
  return Math.min(d, n - d);
}

function inEllipse(u, v, centerU, centerV, radiusU, radiusV, n) {
  const du = periodicDU(u, centerU, n) / radiusU;
  const dv = (v - centerV) / radiusV;
  return du * du + dv * dv <= 1;
}

/**
 * 浮雕覆盖判定（连续格坐标）。artwork 结构见 defaultWorkOrder().artwork。
 * 返回 true 表示该点属于浮雕实料（alpha=255）。
 */
export function reliefCover(u, v, n, art) {
  let cover = false;
  // 1) 轴向起伏的周向脊带（坡形轮廓的主体）。
  for (const band of art.bands ?? []) {
    const wave = (band.wave ?? 0) * Math.cos(TAU * (u / (band.period ?? n)) + (band.phase ?? 0));
    const centerV = band.v + wave;
    if (Math.abs(v - centerV) <= band.half) cover = true;
  }
  // 2) 沿周向重复的凸苞（每行读到的轮廓随 v 变化，形成逐行差异）。
  for (const boss of art.bosses ?? []) {
    const count = boss.count ?? Math.round(n / boss.period);
    const step = n / count;
    for (let k = 0; k < count; k++) {
      const cu = (boss.u0 ?? 0) + k * step + (boss.shift ?? 0) * Math.sin(TAU * v / (boss.vPeriod ?? 12));
      if (inEllipse(u, v, cu, boss.v, boss.ru, boss.rv, n)) { cover = true; break; }
    }
  }
  // 3) 周向连续的细脊线。
  for (const rib of art.ribs ?? []) {
    const dv = Math.abs(v - rib.v);
    if (dv <= rib.half) {
      const phase = rib.phase ?? 0;
      const wobble = (rib.wobble ?? 0) * Math.cos(TAU * u / (rib.period ?? n) + phase);
      if (Math.abs(v - (rib.v + wobble)) <= rib.half) cover = true;
    }
  }
  // 4) 接头刻度区对应的轴向注册槽（低轮廓通道）：从实料中挖空。
  for (const ch of art.channels ?? []) {
    if (u >= ch.from && u <= ch.to) cover = false;
  }
  // 5) 浮雕孔洞（按透明度进入距离场，与工坊 holes 流程一致）。
  for (const hole of art.holes ?? []) {
    if (inEllipse(u, v, hole.u, hole.v, hole.ru, hole.rv, n)) cover = false;
  }
  return cover;
}

/**
 * 生成圆周浮雕长条图像（RGBA，尺寸 N*sampleX × M*sampleY，≤384 边长由工单约束）。
 * @param {object} wo 完整工单（至少含 scale、bake.samplesPerCellX/Y、artwork）
 */
export function buildCircumStrip(wo) {
  const grid = resolveScale(wo.scale);
  const sx = wo.bake?.samplesPerCellX ?? 8;
  const sy = wo.bake?.samplesPerCellY ?? 8;
  if (!Number.isInteger(sx) || !Number.isInteger(sy) || sx < 1 || sy < 1) {
    throw new Error('烘焙采样倍率必须是正整数。');
  }
  const width = grid.columns * sx;
  const height = grid.rows * sy;
  if (width > 384 || height > 384) throw new Error('圆周长条像素边长不得超过 384（请减小网格或采样倍率）。');
  const image = rgba(width, height);
  const art = wo.artwork ?? {};
  for (let y = 0; y < height; y++) {
    // 像素中心的轴向格坐标；行号沿 +Y 向下递增（与烘焙栅格一致）。
    const v = (y + 0.5) / sy;
    for (let x = 0; x < width; x++) {
      // 像素中心的纹理格坐标 t，再换成刻度格坐标 u 构图。
      const t = (x + 0.5) / sx;
      const u = textureToScaleU(grid, t);
      if (reliefCover(u, v, grid.columns, art)) {
        image.data.set(RELIEF_COLOR, (y * width + x) * 4);
      }
    }
  }
  return {image, grid, width, height};
}
