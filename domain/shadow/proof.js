// 硬影反推 · 校样编排：工单 -> 合法面集合 -> 逐格探针 -> 总高最小校样
// -> 物理格距法线/真实落影 -> 斜光稿与新灯稳定性复查 -> 可落盘报告与图像。

import {normalizeOrder, WorkOrderError, fromFixed, LIT, SHADOW, UNKNOWN} from './contract.js';
import {analyzeOrder, ConflictError} from './solver.js';
import {
  heightsMm, physicalNormals, renderDraft, renderAmbiguityMap,
  renderHeightGray, renderNormalMap, physicalShadowMask, codeToLabel,
} from './geometry.js';

export const REPORT_FORMAT = 'qiling-shadow-proof/1';
export const CONFLICT_FORMAT = 'qiling-shadow-conflict/1';

export function safeName(id) {
  return String(id ?? 'light').replace(/[^\w一-龥-]+/g, '_').slice(0, 48) || 'light';
}

function mm(valueScaled, order) {
  return fromFixed(valueScaled, order.scale, order.digits);
}

function labelCounts(cells) {
  const counts = {[LIT]: 0, [SHADOW]: 0, [UNKNOWN]: 0};
  for (const cell of cells) counts[cell.selected]++;
  return counts;
}

// 主入口。images: { outline?: RGBAImage, photos?: RGBAImage[] }
// options: { cellPx?: number, newLights?: rawLightSpec[]（追加新灯） }
// 返回 { ok:true, report, artifacts } 或 { ok:false, conflict }。
export function runWorkOrder(raw, images = {}, options = {}) {
  let order;
  try {
    const augmented = options.newLights && options.newLights.length
      ? {...raw, newLights: [...(raw.newLights ?? raw.proofLights ?? []), ...options.newLights]}
      : raw;
    order = normalizeOrder(augmented, images);
    if (options.cellPx) order.cellPx = options.cellPx;
  } catch (err) {
    if (err instanceof WorkOrderError) {
      return {ok: false, conflict: {
        format: CONFLICT_FORMAT, kind: err.kind || 'format',
        message: err.message, details: err.details ?? {},
      }};
    }
    throw err;
  }

  let analysis;
  try {
    analysis = analyzeOrder(order, {newLights: order.newLights});
  } catch (err) {
    if (err instanceof ConflictError) {
      return {ok: false, conflict: {format: CONFLICT_FORMAT, ...err.conflict}};
    }
    throw err;
  }

  const {probes, proofScaled, totalScaled, observationCheck, newLightChecks} = analysis;
  const hMm = heightsMm(proofScaled, order);
  const normals = physicalNormals(hMm, order.rows, order.cols, order.dxMm, order.dyMm);

  const cells = probes.map(p => ({
    r: p.r, c: p.c,
    inside: p.inside,
    measuredMm: p.measuredScaled == null ? null : mm(p.measuredScaled, order),
    heightMm: mm(proofScaled[p.id], order),
    minMm: mm(p.minScaled, order),
    maxMm: mm(p.maxScaled, order),
    determined: p.determined,
  }));

  const surface = [];
  for (let r = 0; r < order.rows; r++) {
    const row = [];
    for (let c = 0; c < order.cols; c++) row.push(mm(proofScaled[r * order.cols + c], order));
    surface.push(row);
  }

  const artifacts = [];
  artifacts.push({filename: 'height-map.png', ...renderHeightGray(hMm, order)});
  artifacts.push({filename: 'normals-map.png', ...renderNormalMap(normals, order)});

  // 已装照片灯：用校样面重算物理法线明暗与真实落影，出斜光稿。
  const draftFiles = [];
  order.lights.forEach((light, i) => {
    const shadowMask = physicalShadowMask(hMm, order, light);
    const image = renderDraft({hMm, normals, order, light, shadowMask, cellPx: order.cellPx});
    const filename = `proof-draft-${i + 1}-${safeName(light.id)}.png`;
    artifacts.push({filename, ...image});
    draftFiles.push(filename);
  });

  // 新灯：校样面斜光稿 + 合法面逐格稳定性图。
  const newLightReports = newLightChecks.map((check, i) => {
    const light = order.newLights[i];
    const shadowMask = physicalShadowMask(hMm, order, light);
    const draft = renderDraft({hMm, normals, order, light, shadowMask, cellPx: order.cellPx});
    const draftFile = `new-draft-${i + 1}-${safeName(light.id)}.png`;
    artifacts.push({filename: draftFile, ...draft});
    const report = {
      lightId: check.lightId, direction: check.direction, kind: check.kind,
      azimuth: check.azimuth, elevation: check.elevation, riseMm: check.riseMm,
      draft: draftFile,
    };
    if (check.cells) {
      const amb = renderAmbiguityMap(check.cells, order, order.cellPx);
      const ambFile = `ambiguity-${i + 1}-${safeName(light.id)}.png`;
      artifacts.push({filename: ambFile, ...amb});
      report.ambiguityMap = ambFile;
      report.counts = check.counts;
      report.labelCountsSelected = labelCounts(check.cells);
      report.changingCells = check.cells
        .filter(cell => cell.legal === 'mixed')
        .map(cell => ({r: cell.r, c: cell.c, selected: cell.selected, legal: cell.legal}));
      report.cells = check.cells.map(cell => ({
        r: cell.r, c: cell.c, inside: cell.inside, selected: cell.selected, legal: cell.legal,
      }));
    } else {
      report.note = check.note;
    }
    return report;
  });

  const determinedCount = cells.filter(c => c.determined && c.inside).length;
  const ambiguousCount = cells.filter(c => !c.determined && c.inside).length;

  const report = {
    format: REPORT_FORMAT,
    workOrderId: order.id,
    grid: {rows: order.rows, cols: order.cols, dxMm: order.dxMm, dyMm: order.dyMm, cellPx: order.cellPx},
    quantization: {scale: order.scale, digits: order.digits},
    tiersMm: order.tiersMm,
    edgeMaxDiffMm: order.edgeMm,
    outline: {source: order.insideSource, insideCount: order.insideCount, alphaThreshold: order.alphaThreshold},
    lights: order.lights.map(l => ({
      id: l.id, direction: l.dirName, kind: l.kind,
      step: l.step ? {dr: l.step.dr, dc: l.step.dc} : null,
      riseMm: l.riseMm, labelCounts: l.labelCounts,
    })),
    newLights: newLightReports.map(n => ({
      lightId: n.lightId, direction: n.direction, kind: n.kind,
      azimuth: n.azimuth, elevation: n.elevation, riseMm: n.riseMm,
    })),
    summary: {
      insideCells: order.insideCount,
      determinedCells: determinedCount,
      ambiguousCells: ambiguousCount,
      totalHeightMm: mm(totalScaled, order),
      totalHeightScaled: totalScaled,
      proofRule: '全部合法面中总高（格心高度之和）最小的一张',
    },
    observationCheck: observationCheck.map(c => ({
      lightId: c.lightId, direction: c.direction,
      checked: c.checked, matched: c.matched,
      consistent: c.mismatches.length === 0,
      mismatches: c.mismatches,
    })),
    cells,
    surface,
    newLightReports,
    artifacts: artifacts.map(a => ({filename: a.filename, width: a.width, height: a.height, channels: a.channels ?? 4})),
    notices: order.notices,
  };

  return {ok: true, report, artifacts};
}

export function probeCsv(report) {
  const header = 'r,c,inside,measured_mm,height_mm,min_mm,max_mm,determined';
  const lines = report.cells.map(c => [
    c.r, c.c, c.inside ? 1 : 0,
    c.measuredMm == null ? '' : c.measuredMm,
    c.heightMm, c.minMm, c.maxMm, c.determined ? 1 : 0,
  ].join(','));
  return [header, ...lines].join('\n') + '\n';
}

// 供 UI / 外部调用：再导出标签常量与转换工具。
export {LIT, SHADOW, UNKNOWN, codeToLabel};
