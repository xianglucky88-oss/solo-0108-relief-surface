// 工单：足迹、横纵摆向、落点、磨量与动作限；要求一律挂在原格。
import {GRAINS,footprintCells,inside,indexOf} from './grind-grid.js';
export const SWINGS=['horizontal','vertical'];
export function order(g,spec){
  if(!SWINGS.includes(spec.swing))throw new Error('摆向仅支持横向或纵向。');
  const {landing:[x,y]}=spec;
  if(!inside(g,x,y))throw new Error('落点越出格台。');
  for(const field of ['allowance','actionLimit'])
    if(!Number.isInteger(spec[field])||spec[field]<0)throw new Error('磨量与动作限须为非负整数。');
  const cells=footprintCells(g,spec.footprint);
  if(!cells.has(indexOf(g,x,y)))throw new Error('落点必须位于足迹内。');
  const requirements=new Map();
  for(const item of spec.requirements??[]){
    const key=indexOf(g,item.x,item.y);
    if(!cells.has(key))throw new Error('厚度与纹向要求只能挂在足迹原格上。');
    const [lo,hi]=item.thickness;
    if(!Number.isFinite(lo)||!Number.isFinite(hi)||lo<0||hi<lo)throw new Error('厚度区间须为非负且下界不大于上界。');
    if(item.grain!==undefined&&!GRAINS.includes(item.grain))throw new Error('指定纹向仅支持横向或纵向。');
    requirements.set(key,{thickness:[lo,hi],grain:item.grain});
  }
  return {footprint:[...cells].map(i=>[i%g.width,Math.floor(i/g.width)]),
    cells,swing:spec.swing,landing:[x,y],allowance:spec.allowance,actionLimit:spec.actionLimit,requirements};
}
