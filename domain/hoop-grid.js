// 圆周套箍切分：公共刻度网格与真实弧长几何。
//
// 刻度坐标全部以“格边索引”为单位：第 e 条格边位于底圆弧长 s = e * dx，
// 其中 dx = 2*pi*R0 / N 是底半径上的单格弧长（底圆弧长）。
// 圆周方向周期为 N：第 N 条格边与第 0 条重合（末列与首列相邻）。
// 高度不参与弧宽折算：弧宽一律取底半径 R0 上的真实弧长，高加在底半径上。

export const TAU = Math.PI * 2;

/**
 * 归一化工单中的刻度/烘焙尺度，补全派生量。
 * @param {object} scale 工单 scale 段
 */
export function resolveScale(scale) {
  const columns = integer(scale.columns, 'scale.columns');
  const rows = integer(scale.rows, 'scale.rows');
  if (columns < 4 || rows < 2) throw new Error('刻度网格至少需要 4 列、2 行。');
  const baseRadius = number(scale.baseRadius, 'scale.baseRadius', 1e-6);
  const axialPitch = number(scale.axialPitch, 'scale.axialPitch', 1e-6);
  const circumference = TAU * baseRadius;
  const arcPitch = scale.arcPitch == null
    ? circumference / columns
    : number(scale.arcPitch, 'scale.arcPitch', 1e-6);
  if (Math.abs(arcPitch * columns - circumference) > 1e-6 * circumference) {
    throw new Error('arcPitch 与 baseRadius/columns 不一致：底圆弧长必须等于 2πR0/N。');
  }
  const direction = scale.direction === -1 || scale.direction === '-1' ? -1 : 1;
  const installAngleDeg = number(scale.installAngleDeg ?? 0, 'scale.installAngleDeg', -360, 360);
  // 安装角换算成格数（允许小数；纹样相对共同起线的角偏移，全流程唯一映射）。
  const installCells = installAngleDeg / 360 * columns;
  return {
    columns, rows, baseRadius, axialPitch, circumference, arcPitch,
    originEdge: integer(scale.originEdge ?? 0, 'scale.originEdge'),
    direction, installAngleDeg, installCells,
  };
}

export function integer(value, name) {
  const n = Number(value);
  if (!Number.isInteger(n)) throw new Error(`${name} 必须是整数，收到 ${value}`);
  return n;
}

export function number(value, name, min = -Infinity, max = Infinity) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new Error(`${name} 必须是 ${min}..${max} 之间的有限数，收到 ${value}`);
  }
  return n;
}

/** 把任意格边索引折回 [0,N)。 */
export function wrapEdge(e, n) {
  return ((e % n) + n) % n;
}

/**
 * 顺刻度方向（direction=+1 为索引增大）从格边 a 到格边 b 的格数，
 * 结果在 [0,N)。这是过零片弧宽必须使用的环绕距离：
 * 例如 a=34、b=8、N=48 时得到 22，而不是 -26。
 */
export function forwardCells(a, b, n) {
  return ((b - a) % n + n) % n;
}

/** 格数 -> 底圆真实弧长（mm）。 */
export function cellsToArc(cells, grid) {
  return cells * grid.arcPitch;
}

/**
 * 把可能越过 [0,C) 的弧长区间 [lo, hi]（lo<=hi，单位 mm，坐标以起线 s=0
 * 为原点、沿刻度正向）切成若干落在 [0,C) 内的线段，供环绕采样使用。
 * 返回 [{start,end}]，start/end 均在 [0,C] 且 start<=end，线段互不重叠。
 */
export function circularIntervalSegments(lo, hi, circumference) {
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi < lo) {
    throw new Error(`非法弧长区间 [${lo}, ${hi}]`);
  }
  const segments = [];
  let x = lo;
  // 区间长度不应超过整周；工单压边远小于周长，这里仍做健壮处理。
  while (x < hi - 1e-12) {
    const base = Math.floor(x / circumference) * circumference;
    const segLo = Math.max(x, base);
    const segHi = Math.min(hi, base + circumference);
    const a = Math.max(0, segLo - base);
    const b = Math.min(circumference, segHi - base);
    if (b > a + 1e-12) segments.push({ start: a, end: b });
    x = segHi;
    if (hi - lo > circumference + 1e-9) break; // 超过一周的区间按一周处理
  }
  return segments;
}

/**
 * 刻度格坐标 u（[0,N)，可带小数） -> 光栅纹理格坐标 t。
 * direction=+1：纹理列增大方向与刻度正向一致，纹样在安装角处整体偏移。
 * direction=-1：刻度正向与纹理列方向相反。
 */
export function scaleToTextureU(grid, u) {
  const { columns: N, installCells, direction } = grid;
  const v = direction === 1 ? u - installCells : installCells - u;
  return ((v % N) + N) % N;
}

/** 光栅纹理格坐标 t -> 刻度格坐标 u（scaleToTextureU 的逆映射）。 */
export function textureToScaleU(grid, t) {
  const { columns: N, installCells, direction } = grid;
  const u = direction === 1 ? t + installCells : installCells - t;
  return ((u % N) + N) % N;
}

/** 刻度格边 e（整数） -> 该切边在源光栅中的浮点列坐标（像素中心系）。 */
export function edgeToPixelX(grid, imageWidth, edge) {
  const t = scaleToTextureU(grid, wrapEdge(edge, grid.columns));
  return (t / grid.columns) * imageWidth;
}

/** 行号 r -> 该行轴向带在光栅中的像素行范围 [y0,y1)。 */
export function rowPixelBand(resultHeight, rows, r) {
  return {
    y0: Math.floor((r * resultHeight) / rows),
    y1: Math.ceil(((r + 1) * resultHeight) / rows),
  };
}

/** 两个整数序列相邻差是否满足邻行最大错格。 */
export function staggerOk(prev, next, maxShift) {
  return Math.abs(next - prev) <= maxShift;
}

/** 数值比较用的容差。 */
export const EPS = 1e-9;
export function nearlyEqual(a, b, eps = 1e-8) {
  return Math.abs(a - b) <= eps;
}
