import {bake} from './domain/project.js';
import {demo} from './domain/demo.js';
import {validateOrder, defaultOrder} from './domain/workorder.js';
import {makeScene} from './domain/scene.js';
import {direction} from './domain/camera.js';
import {applyStroke, inkedFaces} from './domain/ink.js';
import {parameters} from './ui/parameters.js';
import {updateMaps} from './ui/panels.js';
import {showProbe} from './ui/readback.js';
import {saveReport} from './ui/report-file.js';
import {openImage, saveImage, paint} from './ui/raster-io.js';
import {pixel} from './ui/pointer.js';
import {handle, show} from './ui/notice.js';
import {orderForm} from './ui/order-form.js';
import {ObliqueView} from './ui/oblique-view.js';
import {saveInk, readInkFile, reopenInk} from './ui/ink-file.js';
import {preview} from './domain/preview.js';
import {renderInkTop} from './domain/render.js';

const $ = id => document.getElementById(id);
const form = $('profile'), notice = $('notice'), lit = $('light'), oblique = $('oblique');
const obliqueView = new ObliqueView(oblique);
let image = demo(), result, scene, strokes = [];

const angles = () => ({
  azimuth: Number($('azimuth').value), elevation: Number($('elevation').value),
  viewAzimuth: Number($('viewAzimuth').value), viewElevation: Number($('viewElevation').value)
});
const updateLight = () => { scene.light = direction(Number($('azimuth').value), Number($('elevation').value)); };

// 正视：保留原斜光校样，再在其上叠墨（墨不改覆盖与拾取）。
function refreshFront() {
  const base = preview(result, Number($('azimuth').value), Number($('elevation').value));
  paint(lit, base);
  const ink = renderInkTop(scene.mesh);
  const layer = document.createElement('canvas');
  layer.width = ink.width; layer.height = ink.height;
  layer.getContext('2d').putImageData(new ImageData(ink.data, ink.width, ink.height), 0, 0);
  lit.getContext('2d').drawImage(layer, 0, 0);
}

function showCenter() {
  const hit = scene.center(), node = $('center-probe');
  node.textContent = hit
    ? `中心首面 #${hit.faceId}（行 ${hit.cell[1]}，列 ${hit.cell[0]}，三角 ${hit.triangle}）高度 ${hit.height.toFixed(2)}，深度 ${hit.depth.toFixed(2)}`
    : '中心未命中实体面，不可从归属面落笔。';
}

function rebuildScene(persistInk = []) {
  const order = validateOrder({...defaultOrder, ...orderForm($('order'), angles())});
  scene = makeScene(result, order);
  scene.result = result;
  updateLight();
  for (const id of persistInk) if (scene.mesh.triangles[id]) scene.mesh.triangles[id].ink = true;
  obliqueView.rebuild(scene);
  showCenter();
}

function apply(next) {
  result = bake(next, parameters(form));
  image = next; strokes = [];
  updateMaps($('depth'), $('normal'), result);
  rebuildScene();
  refreshFront();
  showProbe($('probe'), result, Math.floor(result.width / 2), Math.floor(result.height / 2));
  show(notice, `已烘焙 ${result.width} × ${result.height}，网格 ${scene.mesh.triangles.length} 面。`);
}

form.onsubmit = handle(notice, e => { e.preventDefault(); apply(image); });
$('open').onchange = handle(notice, async e => apply(await openImage(e.target.files[0], 384, 384)));
$('sample').onclick = handle(notice, () => apply(demo()));

// 换灯：只改未着墨子样；正视同步重绘。
$('azimuth').oninput = $('elevation').oninput = handle(notice, () => {
  updateLight(); obliqueView.shade(scene); refreshFront();
});
// 换相机：几何重建开销较大，用 change（松手/跳格）触发；墨不改覆盖和拾取，转动后仍照常遮挡。
$('viewAzimuth').onchange = $('viewElevation').onchange = handle(notice, () => {
  const keep = inkedFaces(scene.mesh);
  rebuildScene(keep);
});
$('order').onsubmit = handle(notice, e => { e.preventDefault(); rebuildScene(inkedFaces(scene.mesh)); refreshFront(); });

// 斜视落笔：遮挡取首面，种子面在三维笔头半径内沿实体面连续传播。
oblique.onclick = handle(notice, e => {
  const [px, py] = pixel(e, oblique);
  const hit = scene.pickOblique(px, py);
  if (!hit) return show(notice, '该处未命中实体面，无法落笔。', true);
  const changed = applyStroke(scene.mesh, hit.face.id, hit.point, scene.order.radius, scene.order.crease);
  if (!changed.length) return show(notice, '落点超出笔头覆盖范围，未着墨。', true);
  strokes.push({seedFace: hit.face.id, tip: hit.point, radius: scene.order.radius, crease: scene.order.crease});
  obliqueView.shade(scene); refreshFront();
  show(notice, `着墨 ${changed.length} 面（首面 #${hit.face.id}）。`);
});

lit.onclick = e => showProbe($('probe'), result, ...pixel(e, lit));
$('clear-ink').onclick = handle(notice, () => {
  scene.mesh.triangles.forEach(f => f.ink = false); strokes = [];
  obliqueView.shade(scene); refreshFront();
  show(notice, '墨记已清空。');
});
$('save-ink').onclick = handle(notice, async () => {
  await saveInk(scene, image, strokes);
  show(notice, `墨记已保存（${inkedFaces(scene.mesh).length} 面），可跨工位重开。`);
});
$('save-height').onclick = () => saveImage($('depth'), '起棱工坊-高度.png');
$('save-normal').onclick = () => saveImage($('normal'), '起棱工坊-法线.png');
$('save-report').onclick = () => saveReport(result);

$('reopen').onchange = handle(notice, async e => {
  const doc = await readInkFile(e.target.files[0]);
  const order = validateOrder({...defaultOrder, ...doc.order, ...angles()});
  scene = makeScene(result, order); scene.result = result; updateLight();
  const status = await reopenInk(scene, image, doc);
  strokes = doc.strokes.map(s => ({...s, tip: [...s.tip]}));
  obliqueView.rebuild(scene); refreshFront(); showCenter();
  show(notice, status.ok
    ? `墨记已重开，重放一致（${inkedFaces(scene.mesh).length} 面）。`
    : '重放与快照不一致，已按快照恢复墨记。', !status.ok);
});

apply(image);
