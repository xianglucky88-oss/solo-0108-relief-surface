import assert from 'node:assert/strict';
import {nearestLevel,grid,indexOf} from '../domain/grind-grid.js';
import {order} from '../domain/grind-order.js';
import {session,tap,drop,snapshot,reopen} from '../domain/grind-session.js';
import {signoff} from '../domain/grind-signoff.js';
import {plan} from '../domain/grind-planner.js';
import {lamp,mainAxis,multiplier,normalAt,shade,heightDraft} from '../domain/grind-light.js';

const makeGrid=(overrides={})=>grid({width:4,height:3,step:0.5,
  cells:[
    {height:2},{height:2},{height:1.5},{height:1},
    {height:2,protect:true},{height:2},{height:1.5},{height:1},
    {height:1},{height:1},{height:0.5},{height:0},
  ],...overrides});
const foot=[[0,0],[1,0],[2,0],[0,1],[1,1],[2,1]];
const makeOrder=(overrides={})=>order(makeGrid(),{footprint:foot,swing:'horizontal',landing:[1,0],
  allowance:100,actionLimit:50,...overrides});
const idx=(g,x,y)=>indexOf(g,x,y);

const checks={
  quantize(){
    assert.equal(nearestLevel(1,0.5),2);
    assert.equal(nearestLevel(0.25,0.5),1); // 半级向上：0.5 级进到 1
    assert.equal(nearestLevel(0.7499,0.5),1);
    assert.equal(nearestLevel(0.75,0.5),2); // 1.5 级是半级点，向上
    assert.equal(nearestLevel(0,0.5),0); // 最近非负级
    assert.equal(nearestLevel(-0,0.5),0);
  },
  originalCells(){
    const g=makeGrid();
    assert.equal(g.levels[idx(g,2,0)],3); // 1.5 / 0.5
    assert.equal(g.levels[idx(g,3,2)],0);
    assert.equal(g.protect[idx(g,0,1)],1);
    assert.throws(()=>order(g,{footprint:[[9,9]],swing:'horizontal',landing:[0,0],allowance:1,actionLimit:1}),/足迹/);
  },
  topContact(){
    const state=session(makeGrid(),makeOrder({footprint:[[1,0],[2,0],[2,1]],landing:[1,0]}));
    const out=tap(state);
    assert.deepEqual(out.contact,[idx(state.grid,1,0)]); // 只接触足迹最高层
    assert.equal(state.levels[idx(state.grid,1,0)],3);
    assert.equal(state.levels[idx(state.grid,2,0)],3); // 较低格本拍不动
    assert.equal(state.allowance,99); // 耗一份
    assert.equal(state.grain[idx(state.grid,1,0)],1); // 留横向磨纹（0=未磨，1=横，2=纵）
    const second=tap(state); // 降平后下一拍接触三格
    assert.deepEqual(second.contact.sort((a,b)=>a-b),[1,2,6]);
    assert.equal(state.allowance,96);
  },
  protectedStopsWholeTap(){
    const g=makeGrid(),work=makeOrder({footprint:[[0,1],[1,1]],landing:[0,1]});
    const state=session(g,work);
    const out=tap(state);
    assert.equal(out.stopped,true);assert.equal(out.reason,'protected');
    assert.equal(state.allowance,100);assert.equal(state.taps,0);
    assert.equal(state.levels[idx(g,0,1)],4); // 一级未去
  },
  zeroHeightStops(){
    const g=grid({width:2,height:1,step:1,cells:[{height:1},{height:0}]});
    const work=order(g,{footprint:[[0,0],[1,0]],swing:'vertical',landing:[0,0],allowance:10,actionLimit:10});
    const state=session(g,work);
    let out=tap(state);assert.equal(out.stopped,false);
    out=tap(state);assert.equal(out.reason,'zero-height');assert.equal(out.stopped,true);
    assert.equal(state.levels[0],0);assert.equal(state.allowance,9);
  },
  allowanceStops(){
    const g=grid({width:3,height:1,step:1,cells:[{height:2},{height:2},{height:2}]});
    const work=order(g,{footprint:[[0,0],[1,0],[2,0]],swing:'horizontal',landing:[1,0],allowance:2,actionLimit:10});
    const state=session(g,work);
    const out=tap(state); // 整层需三份，余额两份不够
    assert.equal(out.stopped,true);assert.equal(out.reason,'allowance');
    assert.equal(state.allowance,2);assert.equal(state.taps,0);
  },
  oneDropManyTaps(){
    const g=grid({width:2,height:1,step:1,cells:[{height:2},{height:2}]});
    const work=order(g,{footprint:[[0,0],[1,0]],swing:'vertical',landing:[0,0],allowance:10,actionLimit:10});
    const state=session(g,work);
    const out=drop(state);
    assert.equal(out.taps.length,3);assert.equal(state.drops,1); // 一落多拍、磨量共用
    assert.equal(state.allowance,6);
    assert.equal(state.grain[0],2); // 纵磨纹码
    assert.deepEqual(state.log.filter(e=>e.kind==='drop').map(e=>e.drop),[1]);
  },
  reopenKeepsResults(){
    const g=makeGrid(),work=makeOrder();
    const state=session(g,work);
    drop(state,'horizontal',2);
    const saved=snapshot(state);
    const again=reopen(g,work,saved);
    assert.deepEqual(Array.from(again.levels),Array.from(state.levels));
    assert.equal(again.allowance,state.allowance);
    assert.equal(again.drops,state.drops);
    assert.deepEqual(Array.from(again.grain),Array.from(state.grain));
    const before=snapshot(again);
    const blocked=tap(again); // 保护格在顶层，整拍停
    assert.equal(blocked.reason,'protected');
    assert.deepEqual(snapshot(again),before); // 不足交件时保留上次成果
  },
  actionLimit(){
    const g=grid({width:1,height:1,step:1,cells:[{height:5}]});
    const work=order(g,{footprint:[[0,0]],swing:'horizontal',landing:[0,0],allowance:10,actionLimit:2});
    const state=session(g,work);
    tap(state);tap(state);
    const out=tap(state);
    assert.equal(out.reason,'action-limit');assert.equal(state.taps,2);assert.equal(state.levels[0],3);
  },
  signoff(){
    const g=grid({width:2,height:1,step:1,cells:[{height:3},{height:3}]});
    const work=order(g,{footprint:[[0,0],[1,0]],swing:'horizontal',landing:[0,0],allowance:10,actionLimit:10,
      requirements:[{x:0,y:0,thickness:[1,2],grain:'horizontal'},{x:1,y:0,thickness:[1,2],grain:'horizontal'}]});
    const state=session(g,work);
    assert.equal(signoff(state).passed,false);
    tap(state);
    assert.equal(signoff(state).passed,true); // 厚度 2 在区间，纹向已留
    const wrong=session(g,work);
    tap(wrong,'vertical');
    assert.deepEqual(signoff(wrong).fail.map(f=>f.reason),['grain','grain']);
  },
  plannerOptimal(){
    const g=grid({width:2,height:1,step:1,cells:[{height:3},{height:3}]});
    const work=order(g,{footprint:[[0,0],[1,0]],swing:'horizontal',landing:[0,0],allowance:10,actionLimit:10,
      requirements:[{x:0,y:0,thickness:[1,2],grain:'horizontal'},{x:1,y:0,thickness:[1,2],grain:'horizontal'}]});
    const result=plan(g,work);
    assert.equal(result.found,true);
    assert.equal(result.removed,2); // 最少去料：各去一级即满足
    assert.equal(result.dropsCount,1); // 最少落数
    assert.equal(result.state.levels[0],2);
    const impossible=plan(g,order(g,{footprint:[[0,0],[1,0]],swing:'horizontal',landing:[0,0],allowance:0,actionLimit:0,
      requirements:[{x:0,y:0,thickness:[0,1],grain:'horizontal'}]}));
    assert.equal(impossible.found,false);
  },
  plannerFewerDropsTieBreak(){
    const g=grid({width:2,height:1,step:1,cells:[{height:2},{height:2}]});
    const work=order(g,{footprint:[[0,0],[1,0]],swing:'horizontal',landing:[0,0],allowance:10,actionLimit:10,
      requirements:[{x:0,y:0,thickness:[0,1]},{x:1,y:0,thickness:[0,1]}]});
    const result=plan(g,work);
    assert.equal(result.removed,2);
    assert.equal(result.dropsCount,1); // 同样去料，一落拍完优于两落
  },
  lampAxisAndMultiplier(){
    assert.equal(mainAxis(lamp(0,35).vector),'horizontal');
    assert.equal(mainAxis(lamp(90,35).vector),'vertical');
    assert.equal(mainAxis(lamp(45,45).vector),'horizontal'); // 平手取横
    const source=lamp(0,35);
    assert.equal(multiplier(0,source),1); // 未磨
    assert.equal(multiplier(1,source),source.on); // 横磨纹对主横向
    assert.equal(multiplier(2,source),source.off);
    const upright=lamp(90,35);
    assert.equal(multiplier(2,upright),upright.on);
  },
  shadeAndDraft(){
    const g=grid({width:5,height:1,step:1,cells:[{height:2},{height:2},{height:2},{height:1},{height:0}]});
    const work=order(g,{footprint:[[0,0],[1,0],[2,0],[3,0],[4,0]],swing:'horizontal',landing:[0,0],allowance:10,actionLimit:10});
    const state=session(g,work);
    tap(state);
    const source=lamp(0,45);
    const flat=normalAt(g,state.levels,1); // 两侧同高，法线朝上
    assert.ok(Math.abs(flat[2]-1)<1e-9);
    const untouched=shade(state,source,4),ground=shade(state,source,0);
    assert.ok(ground>0&&untouched>0);
    const draft=heightDraft(g,state.levels,[0,2]);
    assert.ok(Math.abs(draft[0]-0.5)<1e-9);
    assert.equal(draft[4],0);
    const reopened=heightDraft(g,reopen(g,work,snapshot(state)).levels,[0,2]); // 换灯不换量程
    assert.deepEqual(Array.from(reopened),Array.from(draft));
  },
};

const ids=process.argv.length>2?process.argv.slice(2):Object.keys(checks);
for(const id of ids){
  if(!Object.hasOwn(checks,id))throw new Error(`未知流程：${id}`);
  checks[id]();
  console.log(`通过 ${id}`);
}
