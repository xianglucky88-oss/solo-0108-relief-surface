// 可回放浮雕砂垫试磨：离散格台与非负级量化。
export const GRAINS=['horizontal','vertical'];
export function nearestLevel(height,step){
  if(!Number.isFinite(height)||height<0)throw new Error('高度须为非负有限数。');
  if(!Number.isFinite(step)||step<=0)throw new Error('物理步长须为正数。');
  // 最近非负级，半级点向上：round(高度/步长)
  return Math.max(0,Math.round(height/step));
}
export function grid({width,height,step,cells}){
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1)throw new Error('格台宽高须为正整数。');
  if(!Number.isFinite(step)||step<=0)throw new Error('物理格距/步长须为正数。');
  const size=width*height;
  const levels=new Uint16Array(size),protect=new Uint8Array(size),grain=new Uint8Array(size);
  for(let i=0;i<size;i++){
    const cell=cells[i];
    if(!cell)continue;
    levels[i]=nearestLevel(cell.height??0,step);
    protect[i]=cell.protect?1:0;
    if(cell.grain!==undefined){
      const code=GRAINS.indexOf(cell.grain);
      if(code<0)throw new Error('纹向仅支持横向或纵向。');
      grain[i]=code;
    }
  }
  return {width,height,step,levels,protect,grain};
}
export const indexOf=(g,x,y)=>y*g.width+x;
export const inside=(g,x,y)=>x>=0&&y>=0&&x<g.width&&y<g.height;
export function footprintCells(g,footprint){
  const set=new Set();
  for(const [x,y]of footprint){
    if(!inside(g,x,y))throw new Error('足迹越出格台。');
    set.add(indexOf(g,x,y));
  }
  if(!set.size)throw new Error('足迹不能为空。');
  return set;
}
