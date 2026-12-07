// 规划：在磨量、落数、动作限内同时达厚度区间与指定纹向；先最少去料，再最少落数。
import {session,snapshot,reopen,tap} from './grind-session.js';
import {signoff} from './grind-signoff.js';
const keyOf=state=>`${state.allowance}|${state.drops}|${state.taps}|${Array.from(state.levels).join(',')}|${Array.from(state.grain).join(',')}`;
function push(heap,node){
  heap.push(node);let i=heap.length-1;
  while(i>0){const p=(i-1)>>1;
    if(heap[p].cost<=node.cost)break;
    [heap[i],heap[p]]=[heap[p],heap[i]];i=p;}
}
function pop(heap){
  const top=heap[0],last=heap.pop();
  if(heap.length){heap[0]=last;let i=0;
    for(;;){const l=i*2+1,r=l+1;let s=i;
      if(l<heap.length&&heap[l].cost<heap[s].cost)s=l;
      if(r<heap.length&&heap[r].cost<heap[s].cost)s=r;
      if(s===i)break;
      [heap[i],heap[s]]=[heap[s],heap[i]];i=s;}}
  return top;
}
const pathOf=(path,swing,newDrop)=>[...path,{swing,newDrop}];
const dropsOf=path=>{
  const drops=[];
  for(const step of path){
    if(step.newDrop||!drops.length)drops.push({swing:step.swing,taps:1});
    else drops[drops.length-1].taps++;
  }
  return drops;
};
export function plan(g,workOrder,{maxNodes=200000}={}){
  const start=session(g,workOrder);
  if(signoff(start).passed)return {found:true,drops:[],removed:0,dropsCount:0,state:snapshot(start),nodes:1};
  const heap=[],seen=new Map();
  const startKey=keyOf(start);
  seen.set(startKey,0);
  push(heap,{cost:[0,0,0],key:startKey,state:snapshot(start),path:[]});
  let nodes=0;
  while(heap.length){
    const node=pop(heap);
    if(++nodes>maxNodes)break;
    const base=reopen(g,workOrder,node.state);
    for(const newDrop of [true,false]){
      for(const swing of workOrder.swing==='horizontal'?['horizontal','vertical']:['vertical','horizontal']){
        if(!newDrop&&node.path.length&&swing!==node.path[node.path.length-1].swing)continue;
        const candidate=reopen(g,workOrder,node.state);
        let outcome;
        if(newDrop){
          if(base.drops>=workOrder.actionLimit)continue;
          candidate.drops++;candidate.log.push({kind:'drop',drop:candidate.drops,swing});
          outcome=tap(candidate,swing);
        }else{
          if(!node.path.length)continue;
          outcome=tap(candidate,swing);
        }
        if(outcome.stopped){if(newDrop)candidate.drops--;continue;}
        const next=snapshot(candidate),key=keyOf(candidate),removed=workOrder.allowance-next.allowance;
        const before=seen.get(key);
        if(before!==undefined&&before<=removed)continue;
        seen.set(key,removed);
        const path=pathOf(node.path,swing,newDrop),cost=[removed,next.drops,next.taps];
        if(signoff(candidate).passed)
          return {found:true,drops:dropsOf(path),removed,dropsCount:next.drops,state:next,nodes};
        push(heap,{cost,key,state:next,path});
      }
    }
  }
  return {found:false,drops:[],reason:'insufficient',nodes};
}
