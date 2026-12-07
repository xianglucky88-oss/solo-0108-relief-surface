// 签件：同时满足厚度区间与指定纹向；保护格须维持原级。
import {GRAINS} from './grind-grid.js';
export function signoff(state){
  const g=state.grid,fail=[];
  for(const i of state.order.cells){
    if(state.protect[i]&&state.levels[i]!==g.levels[i])fail.push({i,reason:'protected'});
    const need=state.order.requirements.get(i);
    if(!need)continue;
    const thickness=state.levels[i]*g.step;
    if(thickness<need.thickness[0]||thickness>need.thickness[1])fail.push({i,reason:'thickness',value:thickness});
    if(need.grain!==undefined&&state.grain[i]!==GRAINS.indexOf(need.grain)+1)fail.push({i,reason:'grain'});
  }
  return {passed:fail.length===0,fail};
}
