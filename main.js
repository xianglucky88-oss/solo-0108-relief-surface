import {bake} from './domain/project.js';
import {demo} from './domain/demo.js';
import {quantize} from './domain/quantize.js';
import {encode} from './domain/deliver.js';
import {parameters} from './ui/parameters.js';
import {readWorkorder} from './ui/workorder-form.js';
import {openParcel,showDelivery,showMismatch,paintDecoded} from './ui/delivery.js';
import {updateMaps,updateLight} from './ui/panels.js';
import {showProbe} from './ui/readback.js';
import {saveReport} from './ui/report-file.js';
import {openImage,saveImage} from './ui/raster-io.js';
import {saveJson} from './ui/save.js';
import {pixel} from './ui/pointer.js';
import {handle,show} from './ui/notice.js';
const $=id=>document.getElementById(id), form=$('profile'), notice=$('notice'), lit=$('light'), orderForm=$('workorder');
let image=demo(), result, parcel=null, mismatch=null;
function light(){updateLight(lit,result,Number($('azimuth').value),Number($('elevation').value));
  if(parcel)paintDecoded($('decoded'),parcel,Number($('azimuth').value),Number($('elevation').value));}
function currentGauges(){try{return readWorkorder(orderForm).gauges;}catch{return [];}}
function refreshDelivery(order){
  showDelivery($('parcel-status'),parcel,order);
  $('save-parcel').hidden=false;$('save-mismatch').hidden=true;
  light();
}
function clearDelivery(){
  parcel=mismatch=null;
  $('save-parcel').hidden=true;$('save-mismatch').hidden=true;
  $('parcel-status').replaceChildren();
  const canvas=$('decoded'),context=canvas.getContext('2d');
  if(canvas.width)context.clearRect(0,0,canvas.width,canvas.height);
}
function apply(next){const baked=bake(next,parameters(form));image=next;result=baked;clearDelivery();updateMaps($('depth'),$('normal'),result);light();
  showProbe($('probe'),result,Math.floor(result.width/2),Math.floor(result.height/2));show(notice,`已烘焙 ${result.width} × ${result.height}。`);}
form.onsubmit=handle(notice,e=>{e.preventDefault();apply(image);});
$('open').onchange=handle(notice,async e=>apply(await openImage(e.target.files[0],384,384)));
$('sample').onclick=handle(notice,()=>apply(demo()));$('azimuth').oninput=$('elevation').oninput=light;
lit.onclick=e=>showProbe($('probe'),result,...pixel(e,lit),parcel);
$('decoded').onclick=e=>{if(parcel)showProbe($('probe'),result,...pixel(e,$('decoded')),parcel);};
orderForm.onsubmit=handle(notice,e=>{
  e.preventDefault();
  const order=readWorkorder(orderForm);
  const outcome=quantize(result.heights,result.mask,result.width,result.height,order);
  if(!outcome.ok){
    parcel=null;mismatch=outcome;
    showMismatch($('parcel-status'),mismatch);
    $('save-parcel').hidden=true;$('save-mismatch').hidden=false;
    show(notice,outcome.message,true);
    return;
  }
  mismatch=null;
  parcel=openParcel(encode(result.mask,outcome,result.width,result.height,order),result,order.gauges);
  parcel.stats=outcome;
  refreshDelivery(order);
  show(notice,`已按工单交付 ${outcome.used} 个实料码，最大实料角差 ${outcome.maxAngle.toFixed(4)}°。`);
});
$('open-parcel').onchange=handle(notice,async e=>{
  const file=JSON.parse(await e.target.files[0].text());
  let order=null;
  try{order=readWorkorder(orderForm);}catch{}
  parcel=openParcel(file,result,order?order.gauges:[]);
  mismatch=null;
  refreshDelivery(order);
  show(notice,'已重开交件并对照当前校样。');
});
$('save-parcel').onclick=()=>{if(parcel)saveJson(parcel.file,'起棱工坊-交件.json');};
$('save-mismatch').onclick=()=>{if(mismatch)saveJson({format:'relief-surface-mismatch/1',...mismatch},'起棱工坊-失配.json');};
$('save-height').onclick=()=>saveImage($('depth'),'起棱工坊-高度.png');$('save-normal').onclick=()=>saveImage($('normal'),'起棱工坊-法线.png');$('save-report').onclick=()=>saveReport(result);
apply(image);
