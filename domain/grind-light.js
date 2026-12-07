// 斜光：各拍实高、物理格距、原法线光照的线性亮度，叠两档纹向倍率。
import {lighting,vector} from './light.js';
import {GRAINS} from './grind-grid.js';
export function lamp(azimuth,elevation,{on=1.15,off=0.85}={}){
  return {azimuth,elevation,on,off,vector:vector(azimuth,elevation)};
}
export function mainAxis(source){
  const x=Math.abs(source[0]),y=Math.abs(source[1]);
  return x>=y?'horizontal':'vertical'; // 平手取横
}
export function multiplier(grainCode,lightSource){
  if(grainCode===0)return 1; // 未磨倍率为 1
  const grain=GRAINS[grainCode-1],axis=mainAxis(lightSource.vector);
  return grain===axis?lightSource.on:lightSource.off;
}
export function normalAt(g,levels,i){
  const x=i%g.width,y=Math.floor(i/g.width);
  const at=(xx,yy)=>xx<0||yy<0||xx>=g.width||yy>=g.height?levels[i]:levels[yy*g.width+xx];
  const dx=(at(x+1,y)-at(x-1,y))*g.step/2;
  const dy=(at(x,y+1)-at(x,y-1))*g.step/2;
  const n=Math.hypot(dx,dy,g.step);
  return [-dx/n,dy/n,g.step/n];
}
export function shade(state,lightSource,i){
  const base=lighting(normalAt(state.grid,state.levels,i),lightSource.vector);
  return base*multiplier(state.grain[i],lightSource);
}
export function lightField(state,lightSource){
  const size=state.grid.width*state.grid.height,out=new Float64Array(size);
  for(let i=0;i<size;i++)out[i]=shade(state,lightSource,i);
  return out;
}
// 高度稿：重开可换灯，高度稿保留原量程。
export function heightDraft(g,levels,range){
  const [lo,hi]=range??[0,Math.max(1,...g.levels)*g.step],span=Math.max(1e-9,hi-lo);
  return Float64Array.from(levels,level=>(level*g.step-lo)/span);
}
