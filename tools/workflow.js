import assert from 'node:assert/strict';
import {bake} from '../domain/project.js';
import {demo} from '../domain/demo.js';
import {rgba} from '../domain/raster.js';
import {preview} from '../domain/preview.js';
import {probe} from '../domain/probe.js';
import {report} from '../domain/report.js';
import {badgeChecks} from './badge-checks.js';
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
};

const all={...checks,...badgeChecks};
const ids=process.argv.length>2?process.argv.slice(2):Object.keys(all);
for(const id of ids){
  if(!Object.hasOwn(all,id))throw new Error(`未知流程：${id}`);
  await all[id]();
  console.log(`通过 ${id}`);
}
