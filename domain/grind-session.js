// 手动、重开、规划共用同一套拍/落规则；重开保留磨纹、落数与余额。
import {GRAINS} from './grind-grid.js';
export function session(g,workOrder){
  const size=g.width*g.height;
  return {grid:g,order:workOrder,
    levels:Uint16Array.from(g.levels),protect:Uint8Array.from(g.protect),grain:Uint8Array.from(g.grain),
    allowance:workOrder.allowance,drops:0,taps:0,log:[]};
}
function topSet(state){
  let top=0;
  for(const i of state.order.cells)top=Math.max(top,state.levels[i]);
  const set=[];
  for(const i of state.order.cells)if(state.levels[i]===top)set.push(i);
  return {top,set};
}
export function tap(state,swing=state.order.swing){
  if(!GRAINS.includes(swing))throw new Error('摆向仅支持横向或纵向。');
  if(state.taps>=state.order.actionLimit)return {stopped:true,reason:'action-limit',contact:[]};
  const {top,set}=topSet(state);
  if(set.some(i=>state.protect[i]))return {stopped:true,reason:'protected',contact:set.slice(),top};
  if(top===0)return {stopped:true,reason:'zero-height',contact:set.slice(),top};
  if(state.allowance<set.length)return {stopped:true,reason:'allowance',contact:set.slice(),top};
  const code=GRAINS.indexOf(swing)+1; // 0 留给未磨，1=横，2=纵
  for(const i of set){state.levels[i]--;state.grain[i]=code;}
  state.allowance-=set.length;state.taps++;
  state.log.push({kind:'tap',drop:state.drops,swing,contact:set.slice(),top});
  return {stopped:false,contact:set.slice(),top};
}
export function drop(state,swing=state.order.swing,maxTaps=Number.POSITIVE_INFINITY){
  if(state.taps>=state.order.actionLimit)
    return {stopped:true,reason:'action-limit',taps:[]};
  const id=state.drops+1,taps=[];
  let count=0,recorded=false;
  for(;;){
    const outcome=tap(state,swing);
    taps.push(outcome);
    if(!recorded&&!outcome.stopped){state.drops=id;state.log.push({kind:'drop',drop:id,swing});recorded=true;}
    if(outcome.stopped)return {stopped:true,reason:outcome.reason,taps};
    if(++count>=maxTaps)return {stopped:false,reason:null,taps};
  }
}
export function snapshot(state){
  return JSON.parse(JSON.stringify({
    levels:Array.from(state.levels),protect:Array.from(state.protect),grain:Array.from(state.grain),
    allowance:state.allowance,drops:state.drops,taps:state.taps,log:state.log}));
}
export function reopen(g,workOrder,saved){
  const state=session(g,workOrder);
  state.levels=Uint16Array.from(saved.levels);
  state.protect=Uint16Array.from(saved.protect);
  state.grain=Uint16Array.from(saved.grain);
  state.allowance=saved.allowance;state.drops=saved.drops;state.taps=saved.taps;
  state.log=Array.isArray(saved.log)?saved.log:[];
  return state;
}
