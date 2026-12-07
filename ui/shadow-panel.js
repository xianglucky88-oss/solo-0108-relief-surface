// 硬影反推工单 · 浏览器面板：粘贴/选择工单 JSON（内联 inside 与 labels），
// 用与 CLI 相同的纯领域核心求解，把校样图像画到 canvas 并提供下载。
// 含 PNG 轮廓/照片的工单请使用 `node tools/shadow.js`（浏览器面板不做像素解码）。

import {runWorkOrder, probeCsv} from '../domain/shadow/proof.js';
import {normalizeOrder} from '../domain/shadow/contract.js';
import {simulateLabelsScaled} from '../domain/shadow/geometry.js';
import {save} from './save.js';
import {show} from './notice.js';

const $ = id => document.getElementById(id);

// 运行时生成一张自洽的 4×4 示例工单（真面 -> 三灯标签），保证点“填入示例”即可烘焙。
export function buildSampleOrder() {
  const rows = 4, cols = 4;
  const trueMm = [0, 1, 2, 1, 1, 2, 3, 2, 2, 3, 3, 1, 1, 2, 1, 0];
  const raw = {
    id: 'browser-sample',
    grid: {rows, cols, dxMm: 2, dyMm: 2},
    tiers: [0, 1, 2, 3],
    edgeMaxDiffMm: 2,
    cellPx: 24,
    measurements: {'2,2': 3},
    lights: [
      {id: 'top', from: 'top', riseMm: 0.5},
      {id: 'left', from: 'left', riseMm: 0.75},
      {id: 'nw', from: 'top-left', riseMm: 0.6},
    ],
    newLights: [{id: 'bottom', from: 'bottom', riseMm: 0.5}],
  };
  const order = normalizeOrder(raw, {});
  const scaled = trueMm.map(v => v * order.scale);
  const token = code => ['unknown', 'lit', 'shadow'][code];
  raw.lights.forEach((light, i) => {
    const codes = simulateLabelsScaled(scaled, order, order.lights[i]);
    light.labels = [];
    for (let r = 0; r < rows; r++) light.labels.push(Array.from(codes.subarray(r * cols, (r + 1) * cols)).map(token));
  });
  return raw;
}

function toImageData(art) {
  const {width, height} = art;
  let rgba;
  if (art.channels === 1) {
    rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const v = art.data[i];
      rgba[i * 4] = v; rgba[i * 4 + 1] = v; rgba[i * 4 + 2] = v; rgba[i * 4 + 3] = 255;
    }
  } else if (art.channels === 3) {
    rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      rgba[i * 4] = art.data[i * 3]; rgba[i * 4 + 1] = art.data[i * 3 + 1];
      rgba[i * 4 + 2] = art.data[i * 3 + 2]; rgba[i * 4 + 3] = 255;
    }
  } else {
    rgba = art.data instanceof Uint8ClampedArray ? art.data : new Uint8ClampedArray(art.data);
  }
  return new ImageData(rgba, width, height);
}

function paint(canvas, art) {
  canvas.width = art.width;
  canvas.height = art.height;
  canvas.getContext('2d').putImageData(toImageData(art), 0, 0);
}

function downloadArtifact(art) {
  const canvas = document.createElement('canvas');
  paint(canvas, art);
  canvas.toBlob(blob => { if (blob) save(blob, art.filename); }, 'image/png');
}

function renderProbeTable(report) {
  const wrap = $('shadow-probes');
  wrap.replaceChildren();
  const table = document.createElement('table');
  table.className = 'shadow-probe-table';
  const head = document.createElement('thead');
  head.appendChild(document.createElement('tr')).innerHTML =
    '<th>行</th><th>列</th><th>轮廓</th><th>实测</th><th>校样高</th><th>合法 min</th><th>合法 max</th><th>确定</th>';
  table.appendChild(head);
  const body = document.createElement('tbody');
  for (const c of report.cells) {
    const tr = document.createElement('tr');
    if (!c.inside) tr.className = 'outside';
    const values = [c.r, c.c, c.inside ? '是' : '外', c.measuredMm ?? '', c.heightMm, c.minMm, c.maxMm, c.determined ? '✓' : '…'];
    for (const v of values) {
      const td = document.createElement('td');
      td.textContent = String(v);
      tr.appendChild(td);
    }
    body.appendChild(tr);
  }
  table.appendChild(body);
  wrap.appendChild(table);
}

let lastResult = null;

function showResult(result) {
  lastResult = result;
  const {report, artifacts} = result;
  $('shadow-result').hidden = false;
  $('shadow-save-json').disabled = false;
  $('shadow-save-csv').disabled = false;

  const byName = name => artifacts.find(a => a.filename === name)
    ?? artifacts.find(a => a.filename.startsWith(name));
  const firstDraft = artifacts.find(a => a.filename.startsWith('proof-draft-'));
  const firstAmb = artifacts.find(a => a.filename.startsWith('ambiguity-'));
  paint($('shadow-draft'), firstDraft ?? artifacts.find(a => a.filename.endsWith('.png')));
  if (firstAmb) paint($('shadow-amb'), firstAmb);
  else $('shadow-amb').getContext('2d').clearRect(0, 0, 9999, 9999);
  paint($('shadow-height'), artifacts.find(a => a.filename === 'height-map.png'));
  paint($('shadow-normal'), artifacts.find(a => a.filename === 'normals-map.png'));

  renderProbeTable(report);

  const dl = $('shadow-downloads');
  dl.replaceChildren();
  for (const art of artifacts) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = `下载 ${art.filename}`;
    btn.onclick = () => downloadArtifact(art);
    dl.appendChild(btn);
  }

  const obs = report.observationCheck.map(c => `${c.lightId} ${c.matched}/${c.checked}${c.consistent ? '✓' : '✗'}`).join('；');
  const news = report.newLightReports.map(n => n.counts
    ? `${n.lightId}: 稳定亮${n.counts.stableLit}/稳定影${n.counts.stableShadow}/会变${n.counts.mixed}`
    : `${n.lightId}: 任意方位渲染`).join('；');
  show($('shadow-notice'),
    `完成：${report.grid.rows}×${report.grid.cols} 格，实格 ${report.summary.insideCells}，` +
    `确定 ${report.summary.determinedCells}，未确定 ${report.summary.ambiguousCells}；` +
    `最小总高校样总高 ${report.summary.totalHeightMm} mm。观测复核 ${obs}。新灯：${news}。`);
}

function showConflict(conflict) {
  lastResult = null;
  $('shadow-result').hidden = true;
  $('shadow-save-json').disabled = true;
  $('shadow-save-csv').disabled = true;
  const detail = conflict.core?.length
    ? '\n冲突核：' + conflict.core.slice(0, 8).map(g => `灯${g.lightId} [${g.r},${g.c}] ${g.label}`).join('；')
    : conflict.rulerConflicts?.length
      ? '\n尺规冲突：' + JSON.stringify(conflict.rulerConflicts)
      : '';
  show($('shadow-notice'), `[停烘] ${conflict.message}${detail}`, true);
}

export function initShadowPanel() {
  const textarea = $('shadow-json');
  const file = $('shadow-file');
  file?.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (!f) return;
    textarea.value = await f.text();
    show($('shadow-notice'), `已读入 ${f.name}，点击“反推并出斜光稿”。`);
  });
  $('shadow-sample')?.addEventListener('click', () => {
    textarea.value = JSON.stringify(buildSampleOrder(), null, 2);
    show($('shadow-notice'), '已填入浏览器内置 4×4 示例（三灯 + 一新灯，标签由已知真面生成）。');
  });
  $('shadow-run')?.addEventListener('click', () => {
    let raw;
    try {
      raw = JSON.parse(textarea.value || '{}');
    } catch (err) {
      show($('shadow-notice'), `工单 JSON 解析失败：${err.message}`, true);
      return;
    }
    const result = runWorkOrder(raw, {}, {});
    if (!result.ok) { showConflict(result.conflict); return; }
    showResult(result);
  });
  $('shadow-save-json')?.addEventListener('click', () => {
    if (lastResult) save(new Blob([JSON.stringify(lastResult.report, null, 2)], {type: 'application/json'}), 'solution.json');
  });
  $('shadow-save-csv')?.addEventListener('click', () => {
    if (lastResult) save(new Blob([probeCsv(lastResult.report)], {type: 'text/csv;charset=utf-8'}), 'probe.csv');
  });
}
