// 报告生成：JSON/CSV/法线 + 自包含 HTML/SVG 与 Markdown。
// 三张剖面对照（目标料面 / 不计步数最低可达料面 / 本计划料面）、四类区域标注、
// 实切面毫米格距法线（孔透明）、机走路径叠加。
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cellXY } from './schema.js';
import { REGION_LABEL_ZH } from './geom.js';

const CAT_COLOR = {
  clamped: '#8a8f98',
  nofit: '#e08a2b',
  unreachable: '#8e5bd0',
  'reachable-unplanned': '#e8c33a',
  planned: '#3fae6a',
  hole: 'transparent',
};
const CAT_DESC = {
  clamped: '夹具占格，刀头足迹不得覆盖',
  nofit: '刀头尺寸/板边/夹具使该格永远无法被足迹覆盖',
  unreachable: '几何上能贴合格，但从逐层入口的合法刀心图走不到',
  'reachable-unplanned': '不计步数可达，但预算内的最优计划未切到可达底',
  planned: '本计划已达到不计步最低可达料面',
  hole: '目标孔/无料孔，法线留透明，可过刀不计去料',
};

function heightColor(h, scaleMax) {
  if (!Number.isFinite(h)) return '#d9dde3';
  const t = Math.max(0, Math.min(1, h / scaleMax));
  // 深靛（低）→ 青 → 木金（高）
  const stops = [
    [0.0, [38, 50, 74]],
    [0.25, [52, 110, 148]],
    [0.5, [121, 183, 201]],
    [0.75, [232, 201, 138]],
    [1.0, [243, 226, 179]],
  ];
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const [t0, c0] = stops[i - 1]; const [t1, c1] = stops[i];
      const u = (t - t0) / (t1 - t0);
      const c = c0.map((v, k) => Math.round(v + (c1[k] - v) * u));
      return `rgb(${c[0]},${c[1]},${c[2]})`;
    }
  }
  return 'rgb(243,226,179)';
}

function esc(s) { return String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch])); }

// 网格热力图 SVG；opts: {cell, showClampHatch, routes:[paths], regionCells, holes}
export function gridMapSvg(C, values, { title, cell = 30, scaleMax = 8, routes = [], region = null, showCoords = true } = {}) {
  const W = C.W, H = C.H, pad = 26;
  const w = W * cell + pad * 2, h = H * cell + pad * 2;
  let s = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}" class="map">`;
  s += `<rect x="0" y="0" width="${w}" height="${h}" fill="#f7f8fa" rx="8"/>`;
  // 坐标
  if (showCoords) {
    s += `<g font-size="9" fill="#6b7280" font-family="ui-monospace,monospace">`;
    for (let x = 0; x < W; x++) s += `<text x="${pad + x * cell + cell / 2}" y="${pad - 6}" text-anchor="middle">${x}</text>`;
    for (let y = 0; y < H; y++) s += `<text x="${pad - 8}" y="${pad + y * cell + cell / 2 + 3}" text-anchor="end">${y}</text>`;
    s += `</g>`;
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const c = y * W + x, X = pad + x * cell, Y = pad + y * cell;
    const v = values[c];
    const isHole = C.target[c] === null || C.target[c] === undefined;
    if (region) {
      const label = region.cells[c].label;
      if (label === 'hole') {
        s += `<rect x="${X}" y="${Y}" width="${cell}" height="${cell}" fill="#ffffff" stroke="#c7ccd6" stroke-width="1"/>`;
        s += `<path d="M${X + 3},${Y + cell - 3} L${X + cell - 3},${Y + 3}" stroke="#c7ccd6" stroke-width="1"/>`;
      } else {
        s += `<rect x="${X}" y="${Y}" width="${cell}" height="${cell}" fill="${CAT_COLOR[label]}" fill-opacity="0.82" stroke="#ffffff" stroke-width="1"/>`;
      }
    } else if (isHole) {
      s += `<rect x="${X}" y="${Y}" width="${cell}" height="${cell}" fill="#ffffff" stroke="#9aa3b2" stroke-width="1"/>`;
      s += `<path d="M${X + 3},${Y + cell - 3} L${X + cell - 3},${Y + 3}" stroke="#9aa3b2" stroke-width="1.2"/>`;
    } else if (v === Infinity || !Number.isFinite(v)) {
      s += `<rect x="${X}" y="${Y}" width="${cell}" height="${cell}" fill="#e3e6ec" stroke="#ffffff" stroke-width="1"/>`;
      s += `<text x="${X + cell / 2}" y="${Y + cell / 2 + 3}" font-size="10" text-anchor="middle" fill="#8a909c">∞</text>`;
    } else {
      s += `<rect x="${X}" y="${Y}" width="${cell}" height="${cell}" fill="${heightColor(v, scaleMax)}" stroke="#ffffff" stroke-width="1"/>`;
      if (cell >= 26) s += `<text x="${X + cell / 2}" y="${Y + cell / 2 + 3.5}" font-size="9.5" text-anchor="middle" fill="${v > scaleMax * 0.62 ? '#3a2c12' : '#eef3f8'}" font-family="ui-monospace,monospace">${Math.round(v * 10) / 10}</text>`;
    }
    if (C.clamps[c]) {
      s += `<rect x="${X}" y="${Y}" width="${cell}" height="${cell}" fill="url(#hatch)" stroke="#5b616e" stroke-width="1.4"/>`;
      s += `<text x="${X + cell / 2}" y="${Y + cell / 2 + 4}" font-size="11" text-anchor="middle" font-weight="700" fill="#2f343d">夹</text>`;
    }
  }
  // 路径叠加
  if (routes.length) {
    s += `<g fill="none" stroke-linecap="round" stroke-linejoin="round">`;
    const palette = ['#d7263d', '#1f7a8c', '#7b2cbf', '#e07a00', '#2a9d8f', '#b5179e'];
    routes.forEach((rt, i) => {
      const col = palette[i % palette.length];
      const pts = rt.path.map(p => { const [x, y] = cellXY(p, C.W); return `${pad + x * cell + cell / 2},${pad + y * cell + cell / 2}`; }).join(' ');
      s += `<polyline points="${pts}" stroke="${col}" stroke-width="2.4" opacity="0.9"/>`;
      const [ex, ey] = cellXY(rt.path[0], C.W);
      s += `<circle cx="${pad + ex * cell + cell / 2}" cy="${pad + ey * cell + cell / 2}" r="4.5" fill="${col}" stroke="#fff" stroke-width="1.4"/>`;
    });
    s += `</g>`;
  }
  s += `<defs><pattern id="hatch" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)"><rect width="6" height="6" fill="rgba(120,126,138,0.35)"/><line x1="0" y1="0" x2="0" y2="6" stroke="rgba(40,44,52,0.55)" stroke-width="1.6"/></pattern></defs>`;
  s += `</svg>`;
  return s;
}

// 单条剖面的面积曲线面板
export function sectionPanelSvg(C, sec, surfaceFn, { title, color, categoryOf, cellW = 34, plotH = 150 } = {}) {
  const pts = sec.kind === 'horizontal'
    ? [...Array(C.W).keys()].map(x => ({ i: x, c: sec.fixed * C.W + x, axis: x }))
    : [...Array(C.H).keys()].map(y => ({ i: y, c: y * C.W + sec.fixed, axis: y }));
  const n = pts.length;
  const padL = 34, padR = 10, padT = 18, padB = 26;
  const w = padL + padR + n * cellW;
  const h = padT + padB + plotH;
  const zMax = 8, zMin = 0;
  const X = i => padL + i * cellW + cellW / 2;
  const Y = v => padT + plotH - ((Math.max(zMin, Math.min(zMax, Number.isFinite(v) ? v : zMax)) - zMin) / (zMax - zMin)) * plotH;
  let s = `<svg viewBox="0 0 ${w} ${h}" class="section" role="img" aria-label="${esc(title)}">`;
  s += `<rect width="${w}" height="${h}" fill="#fff" rx="8"/>`;
  // 网格与纵轴刻度
  for (const zv of [0, 2, 4, 6, 8]) {
    s += `<line x1="${padL}" y1="${Y(zv)}" x2="${w - padR}" y2="${Y(zv)}" stroke="#e6e9ef" stroke-width="1"/>`;
    s += `<text x="${padL - 5}" y="${Y(zv) + 3}" font-size="9" text-anchor="end" fill="#6b7280" font-family="ui-monospace,monospace">${zv}</text>`;
  }
  // 区域色条
  for (let i = 0; i < n; i++) {
    const cat = categoryOf ? categoryOf(pts[i].c) : null;
    const fill = cat ? CAT_COLOR[cat] : '#d7dbe3';
    s += `<rect x="${padL + i * cellW}" y="${padT + plotH + 6}" width="${cellW - 1}" height="10" fill="${fill}" ${cat === 'hole' ? 'fill-opacity="0.5"' : 'fill-opacity="0.85"'}/>`;
    s += `<text x="${X(i)}" y="${padT + plotH + 28}" font-size="9" text-anchor="middle" fill="#6b7280" font-family="ui-monospace,monospace">${pts[i].axis}</text>`;
  }
  s += `<text x="${padL}" y="12" font-size="11" font-weight="700" fill="#1f2937">${esc(title)}</text>`;
  // 面积+折线
  let area = '', line = '';
  pts.forEach((p, i) => {
    const v = surfaceFn(p.c);
    const yy = Number.isFinite(v) ? Y(v) : Y(zMax);
    line += `${i === 0 ? 'M' : 'L'}${X(i)},${yy} `;
    area += `${i === 0 ? `M${X(i)},${Y(0)} L${X(i)},${yy}` : ` L${X(i)},${yy}`}`;
  });
  area += ` L${X(n - 1)},${Y(0)} Z`;
  s += `<path d="${area}" fill="${color}" fill-opacity="0.14"/>`;
  s += `<path d="${line}" fill="none" stroke="${color}" stroke-width="2.2"/>`;
  pts.forEach((p, i) => {
    const v = surfaceFn(p.c);
    if (Number.isFinite(v)) s += `<circle cx="${X(i)}" cy="${Y(v)}" r="2.6" fill="${color}"/>`;
  });
  s += `<text x="${w - padR}" y="${h - 4}" font-size="9" text-anchor="end" fill="#9aa1af">格索引 ${sec.axis === 'x' ? 'X（横，格距 ' + C.dx + ' mm）' : 'Y（纵，格距 ' + C.dy + ' mm）'}</text>`;
  s += `</svg>`;
  return s;
}

export function normalMapSvg(C, normals, { cell = 26 } = {}) {
  const W = C.W, H = C.H, pad = 18;
  const w = W * cell + pad * 2, h = H * cell + pad * 2;
  let s = `<svg viewBox="0 0 ${w} ${h}" class="map" role="img" aria-label="实切面法线图（孔透明）">`;
  s += `<rect width="${w}" height="${h}" fill="#f7f8fa" rx="8"/>`;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const c = y * W + x, X = pad + x * cell, Y = pad + y * cell;
    const n = normals[c];
    if (!n) {
      s += `<rect x="${X}" y="${Y}" width="${cell}" height="${cell}" fill="#ffffff" stroke="#b9c0cc" stroke-width="1"/>`;
      s += `<path d="M${X + 2},${Y + cell - 2} L${X + cell - 2},${Y + 2}" stroke="#b9c0cc" stroke-width="1"/>`;
      continue;
    }
    // 切线空间 RGB 编码 (n*0.5+0.5)*255
    const r = Math.round((n[0] * 0.5 + 0.5) * 255);
    const g = Math.round((n[1] * 0.5 + 0.5) * 255);
    const b = Math.round((n[2] * 0.5 + 0.5) * 255);
    s += `<rect x="${X}" y="${Y}" width="${cell}" height="${cell}" fill="rgb(${r},${g},${b})" stroke="#ffffff" stroke-width="1"/>`;
  }
  s += `</svg>`;
  return s;
}

function legendHtml() {
  return `<div class="legend">${Object.entries(REGION_LABEL_ZH).map(([k, zh]) =>
    `<span class="lg"><i style="background:${CAT_COLOR[k] === 'transparent' ? '#fff' : CAT_COLOR[k]};${k === 'hole' ? 'border:1px dashed #9aa3b2' : ''}"></i>${zh}<em>${CAT_DESC[k]}</em></span>`).join('')}</div>`;
}

export function renderReportHtml(ctx) {
  const { C, plan, receipt, regions, reach, normals, sections, altEval, rejectCases, certify } = ctx;
  const planH = plan.residual;
  const targetVals = C.target.map(t => (t === null ? Infinity : t));
  const reachVals = Array.from(reach.reachH);
  const regionOf = c => regions.cells[c].label;
  const routeMaps = gridMapSvg(C, planH, { title: '本计划料面 + 机走路径', cell: 34, scaleMax: 8, routes: plan.trips });
  const mapTarget = gridMapSvg(C, targetVals, { title: '目标实面', cell: 34, scaleMax: 8 });
  const mapReach = gridMapSvg(C, reachVals, { title: '不计步数最低可达料面', cell: 34, scaleMax: 8 });
  const mapPlan = gridMapSvg(C, planH, { title: '本计划料面（含机走路径）', cell: 34, scaleMax: 8, routes: plan.trips });
  const mapRegion = gridMapSvg(C, new Array(C.W * C.H).fill(0), { title: '区域标注', cell: 34, region: regions });
  const mapNormal = normalMapSvg(C, normals);

  const sectionBlocks = sections.map(sec => {
    const p1 = sectionPanelSvg(C, sec, c => C.target[c] === null ? Infinity : C.target[c], { title: `目标料面 · ${sec.label}`, color: '#374151', categoryOf: regionOf });
    const p2 = sectionPanelSvg(C, sec, c => reach.reachH[c], { title: `不计步数最低可达料面 · ${sec.label}`, color: '#1f7a8c', categoryOf: regionOf });
    const p3 = sectionPanelSvg(C, sec, c => planH[c], { title: `本计划料面 · ${sec.label}`, color: '#d7263d', categoryOf: regionOf });
    return `<section class="secrow"><h3>${esc(sec.label)}</h3><div class="triple">${p1}${p2}${p3}</div></section>`;
  }).join('');

  const tripRows = plan.trips.map((t, i) => {
    const [ex, ey] = cellXY(C.entry[t.layer], C.W);
    return `<tr><td>${i + 1}</td><td>${esc(C.layers[t.layer].id)}（z=${C.layers[t.layer].z}）</td><td>[${ex},${ey}]</td><td>${t.path.length - 1}</td><td class="path">${t.path.map(p => { const [x, y] = cellXY(p, C.W); return `[${x},${y}]`; }).join(' → ')}</td></tr>`;
  }).join('');

  const rejectRows = (rejectCases ?? []).map(rc => `<tr><td>${esc(rc.name)}</td><td>${rc.rejection?.code ?? 'accepted'}</td><td>第 ${rc.rejection?.trip ?? '-'} 趟</td><td>${rc.rejection?.position ? `[${rc.rejection.position[0]},${rc.rejection.position[1]}]` : '-'}</td><td>${esc(rc.rejection?.message ?? '')}</td></tr>`).join('');

  const altBlock = altEval?.kind === 'legal-different-piece' ? `
    <table class="stats"><tr><th>口径</th><th>进给步数</th><th>去料体积 mm³</th><th>与提交计划差额</th></tr>
    <tr><td>提交的最优计划</td><td>${plan.totalSteps} / ${C.budget}</td><td>${plan.volumeRemoved.toFixed(3)}</td><td>—</td></tr>
    <tr><td>实际机走（合法但不同）</td><td>${altEval.actual.totalSteps}</td><td>${altEval.actual.volumeRemoved.toFixed(3)}</td><td>${altEval.delta.volumeRemovedActualMinusPlan.toFixed(3)} mm³（实际少去 ${Math.max(0, -altEval.delta.volumeRemovedActualMinusPlan).toFixed(3)}）</td></tr></table>
    <p class="note">实际件残料场已按其机走记录真实回放（见 <code>alt/evaluation.json</code>），逐格残料差 <code>residualHeightDelta</code> 与体积差一并留档。</p>`
    : `<p class="note">替代实际记录未通过复核：${esc(JSON.stringify(altEval?.rejection ?? altEval))}</p>`;

  const certNote = certify ? (certify.optimal
    ? `<p class="ok">精确搜索已穷尽（${certify.nodes} 节点，${(certify.elapsedMs / 1000).toFixed(1)}s）：本计划即该工单下去料体积最大、同量下步数最少的合法计划。</p>`
    : `<p class="warn">精确搜索达到节点上限（${certify.nodes}），当前交付计划为强搜索最优 incumbent（状态 ${certify.status}）。</p>`) : '<p class="note">未附带离线认证结果。</p>';

  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>铣削行程预审报告 · ${esc(C.id)}</title><style>
:root{--ink:#1f2937;--muted:#6b7280;--line:#e5e7eb;--bg:#f3f5f8;--card:#fff}
*{box-sizing:border-box} body{margin:0;font-family:"PingFang SC","Microsoft YaHei",system-ui,sans-serif;color:var(--ink);background:var(--bg);line-height:1.55}
main{max-width:1280px;margin:0 auto;padding:28px 22px 80px}
h1{font-size:26px;margin:0 0 6px} h2{font-size:20px;margin:34px 0 12px;padding-left:10px;border-left:5px solid #b5793f} h3{font-size:15px;margin:18px 0 8px;color:#374151}
.sub{color:var(--muted);font-size:13px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:18px 0}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px}
.card .k{font-size:12px;color:var(--muted)} .card .v{font-size:20px;font-weight:700;margin-top:2px}
.card .v small{font-size:12px;font-weight:400;color:var(--muted)}
.panel{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px;margin:14px 0;overflow-x:auto}
.triple{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
@media(max-width:1000px){.triple{grid-template-columns:1fr}}
svg{width:100%;height:auto;display:block} .map{max-width:100%}
table{border-collapse:collapse;width:100%;font-size:12.5px;background:#fff} th,td{border:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top} th{background:#f0f2f6}
td.path{font-family:ui-monospace,Menlo,monospace;font-size:11px;max-width:520px;word-break:break-all}
.legend{display:flex;flex-wrap:wrap;gap:8px 16px;margin:10px 0}
.lg{display:inline-flex;align-items:center;gap:6px;font-size:12.5px} .lg i{width:14px;height:14px;border-radius:3px;display:inline-block;border:1px solid rgba(0,0,0,.15)}
.lg em{color:var(--muted);font-style:normal;font-size:11.5px}
.note{font-size:12.5px;color:var(--muted)} .ok{color:#15803d;font-size:13px;font-weight:600} .warn{color:#b45309;font-size:13px;font-weight:600}
.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:14px}
.pill{display:inline-block;padding:2px 9px;border-radius:999px;font-size:12px;font-weight:600} .pill.ok{background:#dcfce7;color:#166534} .pill.bad{background:#fee2e2;color:#991b1b}
code{background:#eef1f5;padding:1px 5px;border-radius:4px;font-size:12px}
</style></head><body><main>
<header><h1>浮雕铣削工单 · 可送机行程预审报告</h1>
<div class="sub">工单 <code>${esc(C.id)}</code> ｜ 网格 ${C.W}×${C.H} 格 ｜ 横格距 ${C.dx} mm、纵格距 ${C.dy} mm（格面积 ${C.cellArea} mm²）｜ 刀头占格 ${C.toolOffsets.length} 格 ｜ 切层 ${C.layers.length} 个 ｜ 总进给步数预算 ${C.budget}</div>
<div style="margin-top:8px"><span class="pill ${receipt.accepted ? 'ok' : 'bad'}">收件端复核：${receipt.accepted ? '通过（记录合法）' : '拒收'}</span>
<span class="pill ok">去料体积 ${plan.volumeRemoved.toFixed(3)} mm³</span>
<span class="pill ok">实际进给/回程 ${plan.totalSteps} 步</span></div></header>

<div class="cards">
<div class="card"><div class="k">去料体积（最优）</div><div class="v">${plan.volumeRemoved.toFixed(2)}<small> mm³</small></div></div>
<div class="card"><div class="k">进给+回程步数</div><div class="v">${plan.totalSteps}<small> / ${C.budget}</small></div></div>
<div class="card"><div class="k">趟数（每趟一口落刀一撤）</div><div class="v">${plan.trips.length}</div></div>
<div class="card"><div class="k">受夹格</div><div class="v">${regions.counts.clamped ?? 0}</div></div>
<div class="card"><div class="k">放不下格</div><div class="v">${regions.counts.nofit ?? 0}</div></div>
<div class="card"><div class="k">送不到格</div><div class="v">${regions.counts.unreachable ?? 0}</div></div>
<div class="card"><div class="k">可达但未列入计划</div><div class="v">${regions.counts['reachable-unplanned'] ?? 0}</div></div>
<div class="card"><div class="k">孔（透明）</div><div class="v">${regions.counts.hole ?? 0}</div></div>
</div>
${certNote}

<h2>1 · 三张料面对照与区域标注</h2>
<div class="legend">${legendHtml()}</div>
<div class="grid2">
<div class="panel"><h3>目标实面（数值=目标料高 mm；斜线=孔）</h3>${mapTarget}</div>
<div class="panel"><h3>不计步数时的最低可达料面</h3>${mapReach}</div>
<div class="panel"><h3>本计划料面（红线路径=实际机走，圆点=逐层入口）</h3>${mapPlan}</div>
<div class="panel"><h3>区域分类图</h3>${mapRegion}</div>
</div>
<div class="panel"><h3>本计划全部机走路径叠加（按趟着色）</h3>${routeMaps}</div>

<h2>2 · 剖面并排对照</h2>
${sectionBlocks}
<p class="note">每个剖面自左至右并排给出三张面板：<b>目标料面</b>（灰）、<b>不计步数最低可达料面</b>（青）、<b>本计划料面</b>（红）；面板下方色条即该剖面各格的区域分类。</p>

<h2>3 · 实切面法线（横纵毫米格距取原相邻格差，孔透明）</h2>
<div class="grid2"><div class="panel">${mapNormal}</div>
<div class="panel"><p class="note">法线由本计划实切残料场 P 计算：边界用单侧原相邻格，内部用中心差分；
∂z/∂x=Δh/(2·${C.dx} mm)，∂z/∂y=Δh/(2·${C.dy} mm)，n=normalize(−∂z/∂x, −∂z/∂y, 1)。
孔格（目标孔或残料为 0）输出透明（SVG 中白底斜线，JSON 中为 null）。完整数值见 <code>normals.json</code>。</p>
<p class="note">切线空间 RGB 编码 R=(nx·0.5+0.5)·255 等；与起棱工坊法线贴图编码一致。</p></div></div>

<h2>4 · 送机行程单（机走记录）</h2>
<div class="panel"><table><thead><tr><th>趟</th><th>切层</th><th>入口[ x,y ]</th><th>步数</th><th>刀心共边序列（首=落刀口，末=回口）</th></tr></thead><tbody>${tripRows}</tbody></table></div>
<p class="note">每趟均从该层入口落刀、沿共边格行走并回到同一入口撤刀（<code>retracted=true</code>）；趟次按切层 z 从高到低排列，撤刀后只换同层或更低层。预算=所有进给边与回程边之和。完整记录见 <code>machine-log.json</code>，收件端复核见 <code>verify.json</code>。</p>

<h2>5 · 收件端违规拒收复核演示（同一工单）</h2>
<div class="panel"><table><thead><tr><th>构造记录</th><th>裁决</th><th>最先违规趟</th><th>刀位</th><th>说明</th></tr></thead><tbody>${rejectRows || '<tr><td colspan=5>未生成拒收案例</td></tr>'}</tbody></table></div>

<h2>6 · 合法件与计划不同时的真实残料与去料差额</h2>
<div class="panel">${altBlock}</div>

<h2>7 · 口径与复算</h2>
<div class="panel"><ul class="note">
<li>体积 = Σ 格面积(${C.cellArea} mm² = ${C.dx}×${C.dy}) × 各格料高减少量(料坯高 − 计划残料高)。</li>
<li>合法条件：放刀与每步足迹全部在界内、不压夹具、不覆盖 target&gt;本层 z 的目标料；刀心只在共边格间移动；每趟入口落刀并回口撤刀；切层不回升；总步数 ≤ ${C.budget}。</li>
<li>无料孔（料高 0）可过刀但不产生去料；同一格同层重复扫过只按最终料高计一次。</li>
<li>“不计步数最低可达料面”= 每层入口合法刀心连通分量内所有足迹可被不限步往返遍历后，每格取能覆盖它的最深层 z 与料坯高的较小值。</li>
<li>复算命令：<code>node milling/src/cli.js all --wo milling/workorder.demo.json --out milling/out</code>；独立规则测试：<code>node milling/check.js</code>。</li>
</ul></div>
</main></body></html>`;
}

export function renderReportMd(ctx) {
  const { C, plan, receipt, regions, altEval, rejectCases, certify } = ctx;
  const L = [];
  L.push(`# 铣削行程预审报告 · ${C.id}`);
  L.push('');
  L.push(`- 网格 ${C.W}×${C.H}；横格距 ${C.dx} mm，纵格距 ${C.dy} mm，格面积 ${C.cellArea} mm²`);
  L.push(`- 刀头占格 ${C.toolOffsets.length} 格：${JSON.stringify(C.toolOffsets)}`);
  L.push(`- 切层（高→低）：${C.layers.map(l => `${l.id}@z=${l.z}`).join('、')}`);
  L.push(`- 逐层入口：${C.layers.map((l, i) => `${l.id}=[${cellXY(C.entry[i], C.W).join(',')}]`).join('；')}`);
  L.push(`- 夹具格（${C.clamps.reduce((a, b) => a + b, 0)}）：${[...Array(C.W * C.H).keys()].filter(c => C.clamps[c]).map(c => `[${cellXY(c, C.W).join(',')}]`).join(' ')}`);
  L.push(`- 总进给步数预算：${C.budget}；本计划用 ${plan.totalSteps} 步；去料体积 **${plan.volumeRemoved.toFixed(3)} mm³**`);
  L.push(`- 收件端复核：${receipt.accepted ? '**通过**' : '**拒收** ' + JSON.stringify(receipt.firstViolation)}`);
  if (certify) L.push(`- 最优性认证：${certify.optimal ? `精确搜索穷尽（${certify.nodes} 节点），体积/步数双最优` : `精确搜索触顶（${certify.nodes}），incumbent 状态 ${certify.status}`}`);
  L.push('');
  L.push('## 区域统计');
  L.push('| 区域 | 格数 | 含义 |'); L.push('|---|---:|---|');
  for (const [k, zh] of Object.entries(REGION_LABEL_ZH)) L.push(`| ${zh}（${k}） | ${regions.counts[k] ?? 0} | ${CAT_DESC[k]} |`);
  L.push('');
  L.push('## 行程单');
  L.push('| 趟 | 层 | 入口 | 步数 | 路径 |'); L.push('|---:|---|---|---:|---|');
  plan.trips.forEach((t, i) => {
    const [ex, ey] = cellXY(C.entry[t.layer], C.W);
    const path = t.path.map(p => `[${cellXY(p, C.W).join(',')}]`).join('→');
    L.push(`| ${i + 1} | ${C.layers[t.layer].id} z=${C.layers[t.layer].z} | [${ex},${ey}] | ${t.path.length - 1} | ${path} |`);
  });
  L.push('');
  L.push('## 逐格残料/区域 CSV 见 residual.csv；法线见 normals.json / normal-map.svg；剖面与地图见 report.html。');
  if (altEval?.kind === 'legal-different-piece') {
    L.push(''); L.push('## 合法不同实际件差额');
    L.push(`- 实际记录：${altEval.actual.totalSteps} 步，去料 ${altEval.actual.volumeRemoved.toFixed(3)} mm³`);
    L.push(`- 计划：${altEval.plan.totalSteps} 步，去料 ${altEval.plan.volumeRemoved.toFixed(3)} mm³`);
    L.push(`- 去料差（实际−计划）：${altEval.delta.volumeRemovedActualMinusPlan.toFixed(3)} mm³；逐格残料差见 alt/evaluation.json。`);
  }
  if (rejectCases?.length) {
    L.push(''); L.push('## 拒收复核案例');
    for (const rc of rejectCases) L.push(`- **${rc.name}**：${rc.rejection?.code ?? 'accepted'}，第 ${rc.rejection?.trip ?? '-'} 趟，刀位 ${rc.rejection?.position ? `[${rc.rejection.position.join(',')}]` : '-'} — ${rc.rejection?.message ?? ''}`);
  }
  L.push('');
  return L.join('\n');
}

export function writeText(path, text) { writeFileSync(path, text, 'utf8'); }
