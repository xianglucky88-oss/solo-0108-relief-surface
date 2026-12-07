// 砂垫试磨面板：把工单、手动拍磨、规划与两档斜光接到浏览器。
import {grid,indexOf} from '../domain/grind-grid.js';
import {order} from '../domain/grind-order.js';
import {session,tap,drop,snapshot,reopen} from '../domain/grind-session.js';
import {signoff} from '../domain/grind-signoff.js';
import {plan} from '../domain/grind-planner.js';
import {lamp,lightField,heightDraft,mainAxis} from '../domain/grind-light.js';
import {show} from './notice.js';

const SCALE=26;
function buildGrid(form){
  const w=Number(form.gw.value),h=Number(form.gh.value),step=Number(form.step.value);
  const cells=[];
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const protectedCell=form.protect.checked&&x===Math.floor(w/2)-1&&y===Math.floor(h/2);
    // 保护格初始低一级：先正常试磨，顶层降到它时整拍停。
    cells.push({height:protectedCell?Math.max(0,Number(form.height.value)-form.step.value):Number(form.height.value),protect:protectedCell});
  }
  return grid({width:w,height:h,step,cells});
}
function buildOrder(g,form){
  const w=g.width,h=g.height,mx=Math.floor(w/2),my=Math.floor(h/2);
  const footprint=[];
  for(let y=Math.max(0,my-1);y<=Math.min(h-1,my+1);y++)
    for(let x=Math.max(0,mx-2);x<=Math.min(w-1,mx+2);x++)footprint.push([x,y]);
  const target=Number(form.target.value);
  return order(g,{footprint,swing:form.swing.value,landing:[mx,my],
    allowance:Number(form.allowance.value),actionLimit:Number(form.limit.value),
    // 保护格不挂厚度/纹向要求：它永不参与去料，但顶层一旦触及便整拍停。
    requirements:footprint
      .filter(([x,y])=>!(form.protect.checked&&x===mx-1&&y===my))
      .map(([x,y])=>({x,y,thickness:[target,target],grain:form.swing.value}))});
}
function render(canvas,state,lightSource){
  const g=state.grid,w=g.width,h=g.height;
  canvas.width=w*SCALE;canvas.height=h*SCALE;
  const ctx=canvas.getContext('2d');
  const field=lightField(state,lightSource),draft=heightDraft(g,state.levels);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=indexOf(g,x,y),inFoot=state.order.cells.has(i);
    const lit=Math.max(0,Math.min(1,field[i]));
    const tone=Math.round(40+190*lit);
    ctx.fillStyle=state.protect[i]?'#8d3a4a':inFoot?`rgb(${tone},${Math.round(tone*0.78)},${Math.round(tone*0.5)})`:'#2b2f33';
    ctx.fillRect(x*SCALE,y*SCALE,SCALE,SCALE);
    ctx.strokeStyle='#1c1715';ctx.strokeRect(x*SCALE,y*SCALE,SCALE,SCALE);
    if(state.grain[i]){ctx.strokeStyle='rgba(20,12,8,.85)';ctx.lineWidth=2;ctx.beginPath();
      if(state.grain[i]===1){ctx.moveTo(x*SCALE+4,y*SCALE+SCALE/2);ctx.lineTo((x+1)*SCALE-4,y*SCALE+SCALE/2);}
      else{ctx.moveTo(x*SCALE+SCALE/2,y*SCALE+4);ctx.lineTo(x*SCALE+SCALE/2,(y+1)*SCALE-4);}
      ctx.stroke();ctx.lineWidth=1;}
    ctx.fillStyle='#fff3dc';ctx.font='10px system-ui';ctx.textAlign='center';
    ctx.fillText(`${state.levels[i]} (${(draft[i]).toFixed(2)})`,x*SCALE+SCALE/2,y*SCALE+SCALE-6);
  }
}
function refresh(view,state,lightSource,notice,extra=''){
  render(view.canvas,state,lightSource);
  const verdict=signoff(state);
  show(notice,`落 ${state.drops} · 拍 ${state.taps} · 余额 ${state.allowance} · ${verdict.passed?'可签件':'未达签件'}${extra?' · '+extra:''}`);
  return verdict;
}
export function mountGrind(root){
  root.innerHTML=`
  <section class="grind"><h2>可回放砂垫试磨</h2>
  <form id="grind-form" class="grind-form">
    <label>格宽<input name="gw" type="number" min="2" max="16" value="8"></label>
    <label>格高<input name="gh" type="number" min="2" max="16" value="6"></label>
    <label>物理步长<input name="step" type="number" min="0.05" step="0.05" value="0.5"></label>
    <label>初始高度<input name="height" type="number" min="0.5" step="0.5" value="2"></label>
    <label>目标厚度<input name="target" type="number" min="0" step="0.5" value="1.5"></label>
    <label>磨量余额<input name="allowance" type="number" min="0" step="1" value="60"></label>
    <label>动作限(拍)<input name="limit" type="number" min="0" step="1" value="40"></label>
    <label>摆向<select name="swing"><option value="horizontal">横向</option><option value="vertical">纵向</option></select></label>
    <label class="check"><input name="protect" type="checkbox" checked>中心格保护</label>
    <label>灯光方位<input name="azimuth" type="range" min="0" max="360" value="0"></label>
    <label>灯光仰角<input name="elevation" type="range" min="5" max="90" value="45"></label>
    <button type="button" id="grind-new">重建格台</button>
  </form>
  <div class="grind-actions">
    <button id="grind-tap">单拍</button><button id="grind-drop">一落多拍</button>
    <button id="grind-plan">规划</button><button id="grind-reopen">重开(留磨纹/落数/余额)</button>
    <button id="grind-save">保存回放</button>
  </div>
  <p id="grind-notice" role="status"></p>
  <canvas id="grind-canvas" aria-label="砂垫试磨格台，数字为级与高度稿"></canvas>
  <p class="hint">纹线为最近一次摆向磨纹；斜光主向：<span id="grind-axis"></span>（未磨倍率 1，同向 1.15，异向 0.85）。</p>
  </section>`;
  const form=root.querySelector('#grind-form'),canvas=root.querySelector('#grind-canvas'),notice=root.querySelector('#grind-notice');
  const readForm=()=>{
    const nums={gw:[2,16,true],gh:[2,16,true],step:[0.05,20,false],height:[0,40,false],target:[0,40,false],allowance:[0,100000,true],limit:[0,100000,true]};
    for(const [name,[min,max,integer]] of Object.entries(nums)){
      const value=Number(form[name].value);
      if(!Number.isFinite(value)||value<min||value>max||(integer&&!Number.isInteger(value)))
        throw new Error(`${name} 须为 ${min}–${max} 之间${integer?'的整数':'的数值'}。`);
    }
  };
  let g=buildGrid(form),work=buildOrder(g,form),state=session(g,work),saved=null,
      lightSource=lamp(Number(form.azimuth.value),Number(form.elevation.value));
  const view={canvas};
  const axis=root.querySelector('#grind-axis');
  const syncAxis=()=>{axis.textContent=mainAxis(lightSource.vector)==='horizontal'?'横向':'纵向';};
  const reset=()=>{readForm();g=buildGrid(form);work=buildOrder(g,form);state=session(g,work);saved=null;syncAxis();refresh(view,state,lightSource,notice,'新格台');};
  root.querySelector('#grind-new').onclick=()=>{try{reset();}catch(error){show(notice,error.message,true);}};
  form.azimuth.oninput=form.elevation.oninput=()=>{lightSource=lamp(Number(form.azimuth.value),Number(form.elevation.value));syncAxis();render(canvas,state,lightSource);};
  const guard=callback=>()=>{try{callback();}catch(error){show(notice,error.message,true);}};
  root.querySelector('#grind-tap').onclick=guard(()=>{const out=tap(state,form.swing.value);refresh(view,state,lightSource,notice,out.stopped?`停因：${reasonText(out.reason)}`:'已拍');});
  root.querySelector('#grind-drop').onclick=guard(()=>{const out=drop(state,form.swing.value);refresh(view,state,lightSource,notice,out.stopped&&out.taps.at(-1)?.stopped?`落内停因：${reasonText(out.reason)}`:`落 ${out.taps.length} 拍`);});
  root.querySelector('#grind-plan').onclick=guard(()=>{
    const result=plan(g,work,{maxNodes:50000});
    if(!result.found){show(notice,'磨量和落数不足以交件，保留上次成果。',true);return;}
    state=reopen(g,work,result.state); // 重放规划落拍
    refresh(view,state,lightSource,notice,`规划 ${result.dropsCount} 落、去料 ${result.removed} 份`);
  });
  root.querySelector('#grind-reopen').onclick=guard(()=>{
    if(!saved){show(notice,'还没有可重开的保存成果。',true);return;}
    if(saved.size!==g.width*g.height){show(notice,'格台已重建，旧成果尺寸不符；请用新格台重新试磨。',true);return;}
    state=reopen(g,work,saved);refresh(view,state,lightSource,notice,'已重开，磨纹/落数/余额保留，灯可换');
  });
  root.querySelector('#grind-save').onclick=guard(()=>{saved=snapshot(state);saved.size=g.width*g.height;show(notice,'已保存当前成果，可随时重开。');});
  syncAxis();refresh(view,state,lightSource,notice,'新格台');
}
const reasonText=reason=>({protected:'触保护格',zeroHeight:'已零高',allowance:'磨量不够整层','action-limit':'动作限'}[reason]??reason);
