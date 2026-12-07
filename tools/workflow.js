import assert from 'node:assert/strict';
import {bake} from '../domain/project.js';
import {demo} from '../domain/demo.js';
import {rgba} from '../domain/raster.js';
import {preview} from '../domain/preview.js';
import {probe} from '../domain/probe.js';
import {report} from '../domain/report.js';
import {
  defaultWorkOrder, prepareSurface, solveHoop, verifyPlan, bruteForceSolve,
} from '../domain/hoop.js';
import {forwardCells, circularIntervalSegments, textureToScaleU, scaleToTextureU} from '../domain/hoop-grid.js';
import {encodePng, decodePng} from './png.js';
const settings={threshold:128,width:4,depth:3,shape:'soft'};
const square=(solid=true)=>{const image=rgba(11,11);if(solid)for(let y=2;y<9;y++)for(let x=2;x<9;x++)image.data[(y*11+x)*4+3]=255;return image;};
const base=bake(square(),settings);
const checks={
  threshold(){const image=square();image.data[3]=127;assert.equal(bake(image,settings).mask[0],0);assert.equal(bake(image,{...settings,threshold:127}).mask[0],1);},
  signed(){assert.equal(probe(base,2,3).distance,0.5);assert.equal(probe(base,1,3).distance,-0.5);assert.equal(probe(base,0,0).distance,0.5-Math.sqrt(8));},
  rounded(){const flat=bake(square(),{...settings,shape:'straight'});assert.ok(probe(flat,2,5).height>probe(base,2,5).height);assert.equal(probe(base,1,5).height,0);},
  normal(){const left=probe(base,2,5).normal,right=probe(base,8,5).normal;assert.ok(left[0]<0&&right[0]>0);assert.ok(Math.abs(Math.hypot(...left)-1)<1e-6);},
  direction(){const up=probe(base,5,2).normal, down=probe(base,5,8).normal;assert.ok(up[1]>0&&down[1]<0);assert.ok(up[2]>0);},
  light(){const a=preview(base,0,35),b=preview(base,180,35);const index=(5*11+2)*4;assert.ok(b.data[index]>a.data[index]);assert.deepEqual(a.data.subarray(0,4),b.data.subarray(0,4));},
  flat(){const image=square(false);const empty=bake(image,settings);assert.ok(empty.heights.every(value=>value===0));assert.deepEqual(probe(empty,2,2).normal,[0,0,1]);assert.equal(report(empty).coverage,0);},
  full(){const image=square();for(let i=3;i<image.data.length;i+=4)image.data[i]=255;const full=bake(image,settings);assert.equal(probe(full,0,0).distance,0.5);assert.equal(probe(full,5,5).height,3);},
  export(){const data=report(base);assert.deepEqual(data.dimensions,[11,11]);assert.equal(data.coverage,49);assert.deepEqual(Array.from(base.normalMap.data.subarray(0,4)),[128,128,255,255]);},
  holes(){const image=demo(), result=bake(image,settings);assert.equal(probe(result,100,100).inside,false);assert.equal(probe(result,100,60).inside,true);assert.ok(report(result).coverage>1000);},
  hoop(){
    // 几何口径：过零片必须环绕计宽，不能用裸减法。
    assert.equal(forwardCells(34,8,48),22);
    const segs=circularIntervalSegments(-5,3,48);
    assert.equal(segs.length,2);
    assert.ok(Math.abs(segs[0].start-43)<1e-9&&Math.abs(segs[0].end-48)<1e-9);
    assert.ok(Math.abs(segs[1].start-0)<1e-9&&Math.abs(segs[1].end-3)<1e-9);
    // 安装角/方向映射必须可逆：纹样方位在切分与装回中不被改变。
    for (const direction of [1,-1]) {
      const grid={columns:48,installCells:4.375,direction};
      for (const u of [0,0.3,7.7,23.9,47.9]) {
        const t=scaleToTextureU(grid,u);
        assert.ok(Math.abs(textureToScaleU(grid,t)-u)<1e-9,`映射往返失败 dir=${direction} u=${u}`);
      }
    }
    // PNG 编解码往返。
    const img=rgba(4,3);for(let i=0;i<img.width*img.height;i++)img.data.set([i*17&255,40,200,255],i*4);
    const back=decodePng(encodePng(img));assert.deepEqual(Array.from(back.data),Array.from(img.data));
    // 默认工单：内置圆周浮雕 -> 实收曲面 -> 精确 DP -> 独立裁决全接收。
    const wo=defaultWorkOrder();
    const surf=prepareSurface(wo);
    assert.equal(surf.result.width,wo.scale.columns*wo.bake.samplesPerCellX);
    const {plan}=solveHoop(wo,surf.result);
    const verdict=verifyPlan(wo,surf.result,plan);
    assert.ok(verdict.accepted,verdict.errors.join('；'));
    assert.equal(verdict.zeroCrossing.piece,'P2'); // 过零长片是 P2
    assert.ok(plan.totalCostMm2>0);
    assert.equal(plan.stripLedger.length,wo.scale.rows*4);
    // 96 条压带台账独立求和等于目标成本（重复受压重复计的记账基础）。
    const ledgerSum=plan.stripLedger.reduce((n,s)=>n+s.costMm2,0);
    assert.ok(Math.abs(ledgerSum-plan.totalCostMm2)<1e-6*plan.totalCostMm2);
    // 逐行装回审计由 verifyPlan 完成；这里再独立核对一行的列划分。
    const r0=plan.rows[0];
    const c1=new Set(r0.widths.find(w=>w.id==='P1').columns);
    const c2=new Set(r0.widths.find(w=>w.id==='P2').columns);
    assert.equal(c1.size+c2.size,wo.scale.columns);
    assert.equal([...c1].filter(c=>c2.has(c)).length,0);
    // 小例：DP 与全序列枚举的最优值一致；且窄片交叠时同一弧段被两条压带各计一次。
    const tiny={
      format:'gongdan/hoop-split/1',id:'TINY',title:'小例',
      units:{},scale:{columns:12,rows:2,baseRadius:6/Math.PI,arcPitch:1,axialPitch:10,
        originEdge:0,direction:1,installAngleDeg:0},
      bake:{threshold:128,width:2,depth:3,shape:'soft',samplesPerCellX:1,samplesPerCellY:1},
      joints:[{id:'J1',zone:{start:2,end:3}},{id:'J2',zone:{start:6,end:7}}],
      forbidden:[],
      pieceLimits:[
        {id:'P1',fromJoint:'J1',toJoint:'J2',minArc:3,maxArc:5},
        {id:'P2',fromJoint:'J2',toJoint:'J1',minArc:7,maxArc:9},
      ],
      maxRowShift:1,press:{arcLength:2.5,heightLimit:5},lighting:{azimuth:135,elevation:35},artwork:{},
    };
    const fake={width:12,height:2,mask:Uint8Array.from({length:24},()=>1),
      heights:Float64Array.from({length:24},()=>1),normals:Float32Array.from({length:72},(_,i)=>i%3===2?1:0)};
    const dp=solveHoop(tiny,fake);
    const bf=bruteForceSolve(tiny,fake);
    assert.ok(bf.sequenceCount>0);
    assert.ok(Math.abs(dp.plan.totalCostMm2-bf.exhaustiveBestCost)<1e-6,
      `DP ${dp.plan.totalCostMm2} != 枚举 ${bf.exhaustiveBestCost}`);
    assert.equal(dp.plan.totalCostMm2,200); // 2 行 × 4 带 × 2.5mm × 10mm
    assert.ok(dp.plan.repeatEvents.length>=2,'窄片交叠应产生重复受压事件');
    const rep=dp.plan.repeatEvents.find(e=>e.row===0);
    assert.ok(Math.abs(rep.overlapArcMm-1)<1e-6,`交叠弧长应为 1mm，收到 ${rep.overlapArcMm}`);
  },
};

const ids=process.argv.length>2?process.argv.slice(2):Object.keys(checks);
for(const id of ids){
  if(!Object.hasOwn(checks,id))throw new Error(`未知流程：${id}`);
  checks[id]();
  console.log(`通过 ${id}`);
}
