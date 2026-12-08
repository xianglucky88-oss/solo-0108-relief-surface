import {bake} from './domain/project.js';
import {demo} from './domain/demo.js';
import {badge} from './domain/sample.js';
import {compose, inspect as inspectBadge, inspectCell, section as sectionOf, shade} from './domain/badge.js';
import {sectionLight} from './domain/workorder.js';
import {parameters} from './ui/parameters.js';
import {updateMaps, updateLight} from './ui/panels.js';
import {showProbe} from './ui/readback.js';
import {showBadge, showLayers, drawSection} from './ui/badge-panels.js';
import {saveReport} from './ui/report-file.js';
import {saveBadgeReport, saveSection} from './ui/badge-file.js';
import {saveImage, readMany, paint} from './ui/raster-io.js';
import {pixel} from './ui/pointer.js';
import {handle, show} from './ui/notice.js';

const $ = id => document.getElementById(id);
const form = $('profile'), notice = $('notice'), lit = $('light');
let image = demo(), result, sheets = [], badgeResult = null;

function light() {
  if (badgeResult) drawLight();
  else updateLight(lit, result, Number($('azimuth').value), Number($('elevation').value));
}

function drawLight() {
  const picture = shade(badgeResult, Number($('azimuth').value), Number($('elevation').value));
  paint($('light'), picture);
  drawSection($('section'), sectionOf(badgeResult));
}

function updateBadgePanels() {
  updateMaps($('depth'), $('normal'), badgeResult);
  $('section-axis').value = badgeResult.order.section.axis;
  $('section-at').value = badgeResult.order.section.at;
  $('section-at').max = (badgeResult.order.section.axis === 'row' ? badgeResult.height : badgeResult.width) - 1;
  $('section-side').value = badgeResult.order.section.side;
  showLayers($('layers'), inspectBadge(badgeResult));
}

function applySingle(next) {
  const baked = bake(next, parameters(form));
  image = next; result = baked; badgeResult = null;
  updateMaps($('depth'), $('normal'), result);
  light();
  showProbe($('probe'), result, Math.floor(result.width / 2), Math.floor(result.height / 2));
  show(notice, `已烘焙单片 ${result.width} × ${result.height}。`);
}

// New badge work order replaces the product only when a valid combination
// exists; otherwise the previous product is kept and the reason is shown.
function composeBadge(raw, nextSheets) {
  let order;
  try { order = JSON.parse(raw); } catch { throw new Error('工单须为合法 JSON。'); }
  const composed = compose(order, nextSheets);
  if (!composed) throw new Error('没有合格的底厚组合，保留上件成品。');
  sheets = nextSheets; badgeResult = composed;
  $('azimuth').value = sectionLight(composed.order);
  updateBadgePanels();
  light();
  const point = inspectCell(composed, Math.floor(composed.width / 2), Math.floor(composed.height / 2));
  showBadge($('probe'), point);
  const summary = inspectBadge(composed).map(layer => `${layer.material} ${layer.base} 毫米`).join('，');
  show(notice, `已叠合 ${composed.width} × ${composed.height}，底厚 ${summary}，接触 ${composed.contact} 格。`);
}

$('open').onchange = handle(notice, async event => {
  const loaded = await readMany(event.target.files, 384, 384);
  composeBadge($('order').value, loaded);
});
$('sample').onclick = handle(notice, () => {
  const sample = badge();
  $('order').value = JSON.stringify(sample.order, null, 2);
  composeBadge($('order').value, sample.sheets);
});
$('bake-badge').onclick = handle(notice, () => {
  if (!sheets.length) { const sample = badge(); $('order').value = JSON.stringify(sample.order, null, 2); sheets = sample.sheets; }
  composeBadge($('order').value, sheets);
});

$('azimuth').oninput = $('elevation').oninput = light;
$('section-axis').onchange = handle(notice, () => {
  if (!badgeResult) return;
  badgeResult.order.section.axis = $('section-axis').value;
  badgeResult.order.section.at = Math.floor((badgeResult.order.section.axis === 'row' ? badgeResult.height : badgeResult.width) / 2);
  $('section-at').value = badgeResult.order.section.at;
  drawLight();
});
$('section-at').oninput = handle(notice, () => {
  if (!badgeResult) return;
  const at = Number($('section-at').value);
  const limit = badgeResult.order.section.axis === 'row' ? badgeResult.height : badgeResult.width;
  if (!Number.isInteger(at) || at < 0 || at >= limit) throw new Error('剖线位置超出网格。');
  badgeResult.order.section.at = at;
  drawSection($('section'), sectionOf(badgeResult));
});
$('section-side').onchange = handle(notice, () => {
  if (!badgeResult) return;
  badgeResult.order.section.side = $('section-side').value;
  $('azimuth').value = sectionLight(badgeResult.order);
  light();
});

lit.onclick = event => {
  const [x, y] = pixel(event, lit);
  if (badgeResult) showBadge($('probe'), inspectCell(badgeResult, x, y));
  else showProbe($('probe'), result, x, y);
};

form.onsubmit = handle(notice, event => { event.preventDefault(); applySingle(image); });
$('save-height').onclick = () => saveImage($('depth'), '起棱工坊-高度.png');
$('save-normal').onclick = () => saveImage($('normal'), '起棱工坊-法线.png');
$('save-report').onclick = () => (badgeResult ? saveBadgeReport(badgeResult) : saveReport(result));
$('save-section').onclick = handle(notice, () => {
  if (!badgeResult) throw new Error('请先叠合徽章，再下载剖面。');
  saveSection(badgeResult);
});

const initial = badge();
$('order').value = JSON.stringify(initial.order, null, 2);
applySingle(demo());
composeBadge($('order').value, initial.sheets);
