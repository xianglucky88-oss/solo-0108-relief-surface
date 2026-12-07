import assert from 'node:assert/strict';
import {bake} from '../domain/project.js';
import {demo} from '../domain/demo.js';
import {rgba} from '../domain/raster.js';
import {preview} from '../domain/preview.js';
import {probe} from '../domain/probe.js';
import {report} from '../domain/report.js';
import {workorder} from '../domain/workorder.js';
import {quantize} from '../domain/quantize.js';
import {physicalNormals} from '../domain/physical.js';
import {encode,decode,FORMAT} from '../domain/deliver.js';
import {compare} from '../domain/compare.js';
const settings={threshold:128,width:4,depth:3,shape:'soft'};
const square=(solid=true)=>{const image=rgba(11,11);if(solid)for(let y=2;y<9;y++)for(let x=2;x<9;x++)image.data[(y*11+x)*4+3]=255;return image;};
const base=bake(square(),settings);
const solid=n=>new Uint8Array(n).fill(1);
const order=value=>workorder({maxCodes:4,heightTolerance:0.1,angleTolerance:180,gauges:[],spacing:[1,1],...value});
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
  deliver(){
    // 先取码数最少：一码 2.2 同高覆盖两簇
    const two=Float64Array.from({length:12},()=>2);two[0]=2.4;
    const few=quantize(two,solid(12),4,3,order({levels:[2,2.2,2.4],heightTolerance:0.25}));
    assert.equal(few.used,1);assert.deepEqual(few.codebook,[0,2.2]);assert.ok(Math.abs(few.sumError-2.4)<1e-9);
    // 再取最大实料角差最小：各候选高差和相同，唯角差可分
    const steps=[1,1.05,1.5,1.55],ramp=Float64Array.from({length:12},(_,i)=>steps[i%4]);
    const calm=quantize(ramp,solid(12),4,3,order({levels:steps}));
    assert.equal(calm.used,2);assert.deepEqual(calm.codebook,[0,1.05,1.55]);assert.ok(calm.maxAngle<1.1);
    // 量具点须精确：工单钉住环格 2.0，自由最优本取 2.05
    const pegged=Float64Array.from({length:9},()=>2);pegged[4]=2.05;
    const exact=quantize(pegged,solid(9),3,3,order({levels:[2,2.05],gauges:[[0,1]]}));
    assert.deepEqual(exact.codebook,[0,2]);assert.equal(exact.codes[1],1);
    // 孔及图外为零，孔底不计实料码数
    const mask=solid(9);mask[4]=0;
    const holed=quantize(Float64Array.from({length:9},()=>1.5),mask,3,3,order({levels:[1.5]}));
    assert.equal(holed.used,1);assert.equal(holed.codes[4],0);assert.deepEqual(holed.codebook,[0,1.5]);
    // 按旧相邻点约定用物理格距求法线
    const bump=Float64Array.from([0,0,0,0,2,0,0,0,0]);
    const wide=physicalNormals(bump,3,3,2,1),tight=physicalNormals(bump,3,3,1,1);
    assert.ok(Math.abs(wide[9]- -0.4472136)<1e-6&&Math.abs(tight[9]- -0.7071068)<1e-6);
    assert.ok(wide[4]>0&&wide[11]>0);
  },
  reopen(){
    // 交件只含整数码、覆盖、格距与码表，可独立解码
    const file={format:FORMAT,dimensions:[3,3],spacing:[2,1],codebook:[0,1.5],coverage:[1,1,1,1,0,1,1,1,1],codes:[1,1,1,1,0,1,1,1,1]};
    const decoded=decode(file);
    assert.equal(decoded.heights[0],1.5);assert.equal(decoded.heights[4],0);
    // 量化交付往返：编码再解码与原面逐格一致
    const mask=solid(9);mask[4]=0;
    const flat=Float64Array.from({length:9},()=>1.5);flat[4]=0;
    const outcome=quantize(flat,mask,3,3,order({levels:[1.5]}));
    const again=decode(encode(mask,outcome,3,3,order({levels:[1.5]})));
    assert.deepEqual(Array.from(again.heights),Array.from(flat));
    assert.ok(compare(flat,mask,3,3,again.heights,again.spacing).maxAngle<1e-3);
    // 对照原面与解码面并定位角差来源
    const original=Float64Array.from({length:9},()=>1.5);original[0]=2;
    const ev=compare(original,solid(9),3,3,decoded.heights,decoded.spacing,[[0,0],[2,2]]);
    assert.deepEqual(ev.worstXY,[1,0]);assert.equal(ev.angles[1],ev.maxAngle);
    assert.equal(ev.gauges[0].exact,false);assert.equal(ev.gauges[1].exact,true);
    // 不符规格的交件被拒
    assert.throws(()=>decode({...file,codes:[2,1,1,1,0,1,1,1,1]}),/码超出码表/);
    assert.throws(()=>decode({...file,coverage:[0,1,1,1,0,1,1,1,1]}),/须用 0 码/);
    assert.throws(()=>decode({...file,codebook:[1,1.5]}),/首项须为 0/);
    assert.throws(()=>decode({...file,codes:[65536,1,1,1,0,1,1,1,1]}),/16 位整数码/);
  },
  mismatch(){
    // 码额不足：至少 3 码而工单限 2 码
    const rows=Float64Array.from({length:9},(_,i)=>Math.floor(i/3)+1);
    const budget=quantize(rows,solid(9),3,3,order({levels:[1,2,3],maxCodes:2,heightTolerance:0.05}));
    assert.equal(budget.ok,false);assert.equal(budget.reason,'budget');assert.equal(budget.needed,3);
    // 无可行码表：容差区间内没有代表高
    const level=quantize(Float64Array.from({length:9},()=>1.5),solid(9),3,3,order({levels:[1,2],heightTolerance:0.2}));
    assert.equal(level.ok,false);assert.equal(level.reason,'level');
    // 无可行码表：量具点原高不在代表高中
    const gauge=quantize(Float64Array.from({length:9},()=>2),solid(9),3,3,order({levels:[2.5],maxCodes:1,gauges:[[1,1]]}));
    assert.equal(gauge.ok,false);assert.equal(gauge.reason,'gauge');
    // 无可行码表：角度容差不可达
    const slope=Float64Array.from({length:9},(_,i)=>(i%3)+1);
    const angle=quantize(slope,solid(9),3,3,order({levels:[2],maxCodes:1,heightTolerance:1,angleTolerance:0}));
    assert.equal(angle.ok,false);assert.equal(angle.reason,'angle');
    // 失配不产出交件，保留原高精度校样
    for(const failed of [budget,level,gauge,angle])assert.equal(failed.codes,undefined);
  },
};

const ids=process.argv.length>2?process.argv.slice(2):Object.keys(checks);
for(const id of ids){
  if(!Object.hasOwn(checks,id))throw new Error(`未知流程：${id}`);
  checks[id]();
  console.log(`通过 ${id}`);
}
