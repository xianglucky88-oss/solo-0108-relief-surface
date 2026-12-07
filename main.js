import {bake} from './domain/project.js';
import {demo} from './domain/demo.js';
import {TileEditor} from './domain/tile-editor.js';
import {parameters} from './ui/parameters.js';
import {updateMaps,updateLight} from './ui/panels.js';
import {showProbePoint} from './ui/readback.js';
import {saveReport} from './ui/report-file.js';
import {openImage,saveImage} from './ui/raster-io.js';
import {handle,show} from './ui/notice.js';
import {bindBrush,bindUndo} from './ui/brush.js';
import {
  paintHeightTile,
  paintNormalTile,
  paintPreviewTile,
  renderAllMaps,
  renderAllPreview,
} from './ui/tile-view.js';

const $=id=>document.getElementById(id);
const form=$('profile'), notice=$('notice'), lit=$('light');
const depth=$('depth'), normal=$('normal'), probeNode=$('probe');
const azimuth=$('azimuth'), elevation=$('elevation'), undoButton=$('undo');
const TILE_SIZE=32;
// A work order keeps a small local tile working set.  It is deliberately much
// smaller than every derived tile for a full large image.
const WORK_ORDER={maxBytes:1_500_000,maxTiles:32};

let editor;
// Stable late-binding facade: opening another image replaces the document but
// the already-bound DOM handlers keep talking to the current document.
const editorApi = {
  get undoCount() { return editor?.undoCount ?? 0; },
  startStroke(...args) { return editor.startStroke(...args); },
  extendStroke(...args) { return editor.extendStroke(...args); },
  finishStroke() { return editor.finishStroke(); },
  flushDirty(callback) { return editor.flushDirty(callback); },
  undo() { return editor?.undo(); },
};

function lightSettings(){
  return [Number(azimuth.value),Number(elevation.value)];
}

function showCenterProbe(){
  if(!editor)return;
  showProbePoint(probeNode,editor.probe(Math.floor(editor.width/2),Math.floor(editor.height/2)));
}

function paintTileUpdate(tile,changes){
  if(changes?.height) paintHeightTile(depth,tile);
  if(changes?.normal) paintNormalTile(normal,tile);
  const [a,e]=lightSettings();
  paintPreviewTile(lit,tile,a,e);
}

function refreshPreview(){
  if(!editor)return;
  const [a,e]=lightSettings();
  renderAllPreview(editor,lit,a,e);
}

let previewFrame=0;
function schedulePreview(){
  if(typeof requestAnimationFrame!=='function'){refreshPreview();return;}
  cancelAnimationFrame(previewFrame);
  previewFrame=requestAnimationFrame(()=>{previewFrame=0;refreshPreview();});
}

function openDocument(image,message){
  const settings=parameters(form);
  // The initial document is allowed one complete bake.  Its result seeds the
  // signed map signatures; afterwards editing goes through chunked tiles.
  const initial=bake(image,settings);
  editor=new TileEditor(image,settings,{
    tileSize:TILE_SIZE,
    sourceBlockSize:TILE_SIZE,
    workOrder:WORK_ORDER,
  });
  editor.primeFromBake(initial);
  updateMaps(depth,normal,initial);
  updateLight(lit,initial,Number(azimuth.value),Number(elevation.value));
  undoButton.disabled=true;
  showCenterProbe();
  show(notice,message ?? `已整图烘焙 ${initial.width} × ${initial.height}，随后按 ${TILE_SIZE}px 瓦片增量更新。`);
}

form.onsubmit=handle(notice,e=>{
  e.preventDefault();
  if(!editor)return;
  editor.setSettings(parameters(form));
  renderAllMaps(editor,depth,normal);
  refreshPreview();
  showCenterProbe();
  show(notice,`已按当前阈值、坡宽、厚度和剖面重建瓦片；预览与导出均使用当前改稿。`);
});

$('open').onchange=handle(notice,async e=>{
  const file=e.target.files?.[0];
  if(!file)return;
  const image=await openImage(file,384,384);
  e.target.value='';
  openDocument(image,`已打开 ${image.width} × ${image.height} 原稿；可跨瓦片拖拽笔触。`);
});
$('sample').onclick=handle(notice,()=>openDocument(demo(),'已载入示例轮廓；在斜光画布上拖拽即可绘制跨瓦片笔触。'));
azimuth.oninput=elevation.oninput=schedulePreview;

$('save-height').onclick=()=>saveImage(depth,'起棱工坊-高度.png');
$('save-normal').onclick=()=>saveImage(normal,'起棱工坊-法线.png');
$('save-report').onclick=()=>saveReport(editor.report());

openDocument(demo());

bindBrush({
  canvas:lit,
  toolSelect:$('tool'),
  sizeInput:$('brush-size'),
  sizeOutput:$('brush-size-value'),
  modeSelect:$('brush-mode'),
  undoButton,
  editor:editorApi,
  onFrame:paintTileUpdate,
  onProbe:(x,y)=>showProbePoint(probeNode,editor.probe(x,y)),
});

bindUndo(undoButton,editorApi,paintTileUpdate,()=>{
  show(notice,'已撤销最近一笔；继续编辑或重新打开素材后，预览和导出仍以当前改稿为准。');
});
