import {bake} from './domain/project.js';
import {demo} from './domain/demo.js';
import {parameters} from './ui/parameters.js';
import {updateMaps,updateLight} from './ui/panels.js';
import {showProbe} from './ui/readback.js';
import {saveReport} from './ui/report-file.js';
import {openImage,saveImage} from './ui/raster-io.js';
import {pixel} from './ui/pointer.js';
import {handle,show} from './ui/notice.js';
import {mountGrind} from './ui/grind-panel.js';
const $=id=>document.getElementById(id), form=$('profile'), notice=$('notice'), lit=$('light');
let image=demo(), result;
function light(){updateLight(lit,result,Number($('azimuth').value),Number($('elevation').value));}
function apply(next){const baked=bake(next,parameters(form));image=next;result=baked;updateMaps($('depth'),$('normal'),result);light();
  showProbe($('probe'),result,Math.floor(result.width/2),Math.floor(result.height/2));show(notice,`已烘焙 ${result.width} × ${result.height}。`);}
form.onsubmit=handle(notice,e=>{e.preventDefault();apply(image);});
$('open').onchange=handle(notice,async e=>apply(await openImage(e.target.files[0],384,384)));
$('sample').onclick=handle(notice,()=>apply(demo()));$('azimuth').oninput=$('elevation').oninput=light;
lit.onclick=e=>showProbe($('probe'),result,...pixel(e,lit));
$('save-height').onclick=()=>saveImage($('depth'),'起棱工坊-高度.png');$('save-normal').onclick=()=>saveImage($('normal'),'起棱工坊-法线.png');$('save-report').onclick=()=>saveReport(result);
mountGrind(document.getElementById('grind'));
apply(image);
