// 工单参数：毫米格距、上方正交视线、与视线垂直的正交画布轴、范围、子样及世界光向。
export const defaultOrder = {
  pitch: 1,            // 毫米格距
  azimuth: 135,        // 视线/光向方位角
  elevation: 35,       // 仰角（90 即沿 -Z 的上方正交视线）
  viewAzimuth: 135,    // 斜视相机方位
  viewElevation: 45,   // 斜视相机仰角
  width: 640,          // 斜视稿画布范围（像素宽）
  samples: 2,          // 每像素子样边数（2×2）
  radius: 6,           // 笔头作用半径（毫米，三维直线距离）
  crease: 60           // 朝上法线夹角限（度）
};

const ranges = {
  pitch: [0.01, 100], azimuth: [0, 360], elevation: [0, 90],
  viewAzimuth: [0, 360], viewElevation: [1, 89],
  width: [64, 2048], samples: [1, 8], radius: [0.01, 1000], crease: [0, 180]
};
const integers = new Set(['width', 'samples']);

export function validateOrder(value) {
  const order = {...defaultOrder, ...value};
  for (const [field, [min, max]] of Object.entries(ranges)) {
    const n = Number(order[field]);
    if (!Number.isFinite(n) || n < min || n > max || (integers.has(field) && !Number.isInteger(n))) {
      throw new Error(`工单参数 ${field} 超出支持范围（${min}–${max}）。`);
    }
  }
  return order;
}
