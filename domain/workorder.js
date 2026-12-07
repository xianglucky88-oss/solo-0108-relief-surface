// 工单：有限代表高、实料码数上限、逐格高度与重算法线夹角容差、须精确的量具点、横纵毫米格距。
export function workorder(value){
  const levels=[...new Set(value.levels)].sort((a,b)=>a-b);
  if(!levels.length||levels.length>65535||levels.some(v=>!Number.isFinite(v)))throw new Error('工单代表高须为 1–65535 个有限数值。');
  if(!Number.isInteger(value.maxCodes)||value.maxCodes<1||value.maxCodes>65535)throw new Error('实料码数上限须为 1–65535 的整数。');
  if(!Number.isFinite(value.heightTolerance)||value.heightTolerance<0)throw new Error('高度容差须为非负数值。');
  if(!Number.isFinite(value.angleTolerance)||value.angleTolerance<0||value.angleTolerance>180)throw new Error('角度容差须为 0–180 度。');
  const spacing=value.spacing;
  if(!Array.isArray(spacing)||spacing.length!==2||spacing.some(v=>!Number.isFinite(v)||v<=0))throw new Error('格距须为横纵两个正数毫米值。');
  const gauges=value.gauges;
  if(!Array.isArray(gauges)||gauges.some(g=>!Array.isArray(g)||g.length!==2||!Number.isInteger(g[0])||!Number.isInteger(g[1])||g[0]<0||g[1]<0))throw new Error('量具点须为非负整数像素坐标。');
  return {levels,maxCodes:value.maxCodes,heightTolerance:value.heightTolerance,angleTolerance:value.angleTolerance,spacing:[...spacing],gauges:gauges.map(g=>[...g])};
}
