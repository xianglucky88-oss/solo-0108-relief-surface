import assert from 'node:assert/strict';
import {bake} from '../domain/project.js';
import {rgba} from '../domain/raster.js';
import {TileEditor} from '../domain/tile-editor.js';
import {demo} from '../domain/demo.js';

const settings = {threshold:128, width:4, depth:3, shape:'soft'};
const close = (a,b,eps=1e-10) => Math.abs(a-b) <= eps;

function squareImage(size=11, inset=2) {
  const image=rgba(size,size);
  for(let y=inset;y<size-inset;y++) for(let x=inset;x<size-inset;x++) {
    const i=(y*size+x)*4;
    image.data[i]=228; image.data[i+1]=183; image.data[i+2]=127; image.data[i+3]=255;
  }
  return image;
}

function compareAllTiles(editor, expected, label) {
  let maxHeightDiff=0, maxNormalDiff=0, checked=0;
  for(const key of editor.allKeys()) {
    const tile=editor.ensureTile(key);
    const [tx,ty]=key.split(':').map(Number);
    const bounds=editor.tileBounds(tx,ty);
    for(let y=bounds.y0;y<bounds.y1;y++) {
      for(let x=bounds.x0;x<bounds.x1;x++) {
        const ti=(y-bounds.y0)*tile.w+(x-bounds.x0);
        const ei=y*expected.width+x;
        assert.equal(tile.mask[ti], expected.mask[ei], `${label} mask ${x},${y}`);
        maxHeightDiff=Math.max(maxHeightDiff,Math.abs(tile.heights[ti]-expected.heights[ei]));
        assert.ok(close(tile.heights[ti],expected.heights[ei],1e-11), `${label} height ${x},${y}: ${tile.heights[ti]} vs ${expected.heights[ei]}`);
        for(let c=0;c<3;c++) {
          const nd=Math.abs(tile.normals[ti*3+c]-expected.normals[ei*3+c]);
          maxNormalDiff=Math.max(maxNormalDiff,nd);
          assert.ok(nd<2e-7, `${label} normal ${x},${y},${c}: ${tile.normals[ti*3+c]} vs ${expected.normals[ei*3+c]}`);
        }
        assert.deepEqual(Array.from(tile.heightMap.subarray(ti*4,ti*4+4)), Array.from(expected.heightMap.data.subarray(ei*4,ei*4+4)), `${label} height map ${x},${y}`);
        assert.deepEqual(Array.from(tile.normalMap.subarray(ti*4,ti*4+4)), Array.from(expected.normalMap.data.subarray(ei*4,ei*4+4)), `${label} normal map ${x},${y}`);
        const raw=expected.distance[ei];
        if(Number.isFinite(raw)&&Math.abs(raw)<=editor.config.width+1e-9) {
          assert.ok(close(tile.distance[ti],raw,1e-10), `${label} in-range distance ${x},${y}: ${tile.distance[ti]} vs ${raw}`);
          assert.equal(tile.distanceSign[ti], raw>0?1:raw<0?-1:0);
        } else {
          assert.ok(Number.isNaN(tile.distance[ti]), `${label} out-of-range distance should be sign-only ${x},${y}`);
          assert.equal(tile.distanceSign[ti], raw>0?1:raw<0?-1:0, `${label} sign ${x},${y}`);
        }
        checked++;
      }
    }
  }
  return {checked,maxHeightDiff,maxNormalDiff};
}

function checkInitialSmall() {
  const image=squareImage(11,2);
  const expected=bake(image,settings);
  const editor=new TileEditor(image,settings,{tileSize:3,sourceBlockSize:3});
  const stats=compareAllTiles(editor,expected,'initial-11');
  console.log('通过 tile-initial-small', stats);
}

function checkDemoTiles() {
  const image=demo();
  const expected=bake(image,{...settings,width:10,depth:7});
  const editor=new TileEditor(image,{...settings,width:10,depth:7},{tileSize:16});
  const stats=compareAllTiles(editor,expected,'demo-200');
  console.log('通过 tile-demo-200', stats);
}

function checkStrokeUndoBudget() {
  const base=squareImage(48,8);
  const baseCopy={width:base.width,height:base.height,data:new Uint8ClampedArray(base.data)};
  const initial=bake(baseCopy,settings);
  const editor=new TileEditor(base,settings,{
    tileSize:8, sourceBlockSize:8,
    workOrder:{maxBytes:42000,maxTiles:6},
  });
  compareAllTiles(editor,initial,'stroke-base');
  editor.primeFromBake(initial);

  const path=[[12,10],[17,14],[22,18],[27,23],[32,29],[37,36]];
  const result=editor.stroke(path,{radius:4,mode:'cover'});
  assert.equal(result.entry.id,1);
  assert.ok(result.updates.length>0);
  assert.ok(editor.cache.size<=6, `cache tiles ${editor.cache.size}`);
  assert.ok(editor.cache.bytes<=editor.workOrder.derivedCacheBytes+1, `cache bytes ${editor.cache.bytes}`);

  const afterImage=editor.toImage();
  const afterExpected=bake(afterImage,settings);
  const stats=compareAllTiles(editor,afterExpected,'after-cross-stroke');
  console.log('通过 tile-cross-stroke', {affected:result.updates.length,...stats,memory:editor.memory()});

  // The current canvases/export oracle is the whole bake of the new manuscript.
  const report=editor.report();
  const afterReport={coverage:afterExpected.mask.reduce((n,v)=>n+v,0)};
  assert.equal(report.coverage,afterReport.coverage);

  const undoEntry=editor.undo();
  assert.ok(undoEntry);
  assert.equal(editor.undoCount,0);
  editor.flushDirty();
  const restored=editor.toImage();
  const restoredAlpha=Array.from({length:base.width*base.height},(_,i)=>restored.data[i*4+3]);
  const baseAlpha=Array.from({length:base.width*base.height},(_,i)=>baseCopy.data[i*4+3]);
  assert.deepEqual(restoredAlpha,baseAlpha,'undo must restore every touched alpha block');
  compareAllTiles(editor,initial,'after-undo');
  console.log('通过 tile-single-stroke-undo');

  // Continue editing after undo; this must be a new current revision.
  const second=editor.stroke([[4,4],[44,44]],{radius:3,mode:'cover'});
  assert.equal(second.entry.id,2);
  const continuedExpected=bake(editor.toImage(),settings);
  compareAllTiles(editor,continuedExpected,'continue-after-undo');
  console.log('通过 tile-continue-after-undo');
}

function checkSignatureSkipAndNeighbor() {
  const image=squareImage(32,4);
  const baked=bake(image,settings);
  const editor=new TileEditor(image,settings,{tileSize:8});
  editor.primeFromBake(baked);
  const key=editor.key(1,1);
  const tile=editor.ensureTile(key);
  const first=editor.publishMaps(tile);
  assert.equal(first.height,false,'prime signature should match recomputed height tile');
  assert.equal(first.normal,false,'prime signature should match recomputed normal tile');

  // An erase stroke crosses the x=16 tile seam and must propagate normal
  // changes into the neighboring tile even when that tile's own source center
  // was only touched through the shared normal halo.
  const beforeNeighbor=editor.ensureTile(editor.key(2,1));
  const beforeNormal=Array.from(beforeNeighbor.normalMap);
  editor.stroke([[14,12],[22,12]],{radius:5,mode:'erase'});
  const afterNeighbor=editor.ensureTile(editor.key(2,1));
  const changed=beforeNormal.some((v,i)=>v!==afterNeighbor.normalMap[i]);
  assert.ok(changed,'neighbor tile normal map must update across tile boundary');
  const expected=bake(editor.toImage(),settings);
  compareAllTiles(editor,expected,'neighbor-normal');
  console.log('通过 tile-signature-neighbor');
}

function checkAllSolidSignOnly() {
  const image=rgba(32,32);
  for(let i=3;i<image.data.length;i+=4) image.data[i]=255;
  const expected=bake(image,{...settings,width:2});
  const editor=new TileEditor(image,{...settings,width:2},{tileSize:16});
  const stats=compareAllTiles(editor,expected,'all-solid');
  assert.ok(stats.checked===1024);
  const center=editor.probe(16,16);
  assert.equal(center.outOfRange,true);
  assert.equal(center.distance,null);
  assert.equal(center.distanceSign,1);
  console.log('通过 tile-all-solid-sign-only', stats);
}

function checkWideSlopeRange() {
  const image=squareImage(128,12);
  const wide={threshold:128,width:64,depth:12,shape:'straight'};
  const expected=bake(image,wide);
  const editor=new TileEditor(image,wide,{tileSize:16,sourceBlockSize:16});
  const stats=compareAllTiles(editor,expected,'wide-range-64');
  const probe=editor.probe(64,64);
  assert.ok(probe.height>0 && probe.height<=12);

  editor.stroke([[50,64],[78,64]],{radius:8,mode:'erase'});
  compareAllTiles(editor,bake(editor.toImage(),wide),'wide-after-cross-stroke');
  editor.undo();
  editor.flushDirty();
  compareAllTiles(editor,expected,'wide-after-undo');
  console.log('通过 tile-wide-range', stats, probe);
}

const checks={
  initialSmall:checkInitialSmall,
  demoTiles:checkDemoTiles,
  strokeUndoBudget:checkStrokeUndoBudget,
  signatureNeighbor:checkSignatureSkipAndNeighbor,
  allSolidSignOnly:checkAllSolidSignOnly,
  wideSlopeRange:checkWideSlopeRange,
};

const ids=process.argv.length>2?process.argv.slice(2):Object.keys(checks);
for(const id of ids){
  if(!Object.hasOwn(checks,id))throw new Error(`未知瓦片检查：${id}`);
  checks[id]();
}
console.log('全部瓦片检查通过');
