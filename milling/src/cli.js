#!/usr/bin/env node
// 铣削工单流水线 CLI：
//   node milling/src/cli.js all     --wo milling/workorder.demo.json --out milling/out
//   node milling/src/cli.js solve   --wo <wo.json> --out <dir>
//   node milling/src/cli.js verify  --wo <wo.json> --log <log.json>
//   node milling/src/cli.js evaluate --wo <wo.json> --log <actual.json> --plan <plan.json>
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadWorkOrder, cellXY, placement } from './schema.js';
import { buildGraphs, buildFit, reachableEnvelope, classifyRegions, surfaceNormals, selectSections } from './geom.js';
import { solvePlan } from './solve.js';
import { verifyLog, planToLog, evaluateActual } from './receiver.js';
import { buildRejectCases, buildAltLog } from './cases.js';
import { renderReportHtml, renderReportMd, normalMapSvg, writeText } from './report.js';

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) args[a.slice(2)] = argv[++i];
    else args._.push(a);
  }
  return args;
}

function ensureDir(p) { mkdirSync(p, { recursive: true }); }
function jwrite(path, obj) { writeFileSync(path, JSON.stringify(obj, null, 2) + '\n', 'utf8'); }

function writeResidualCsv(C, regions, planH, reach) {
  const lines = ['x,y,blank_mm,target_mm,reach_lowest_mm,plan_mm,region,region_zh,tags'];
  const zh = { clamped: '受夹', nofit: '放不下', unreachable: '送不到', 'reachable-unplanned': '可达但未列入计划', planned: '已列入计划', hole: '孔透明' };
  for (const r of regions.cells) {
    const t = C.target[r.c];
    lines.push([r.x, r.y, C.blank[r.c], t === null ? '' : t,
      Number.isFinite(reach.reachH[r.c]) ? reach.reachH[r.c] : '',
      planH[r.c], r.label, zh[r.label] ?? r.label,
      `"${(r.tags || []).join('；').replace(/"/g, "'")}"`].join(','));
  }
  return lines.join('\n') + '\n';
}

export function runAll(woPath, outDir, opts = {}) {
  const C = loadWorkOrder(woPath);
  ensureDir(outDir); ensureDir(join(outDir, 'alt')); ensureDir(join(outDir, 'rejects'));
  const graphs = buildGraphs(C);
  const fit = buildFit(C);
  const reach = reachableEnvelope(C, graphs);

  const plan = solvePlan(C, graphs, { maxNodes: opts.maxNodes ?? 6_000_000 });
  const planH = Float64Array.from(plan.residual);
  const regions = classifyRegions(C, planH, reach, fit);
  const normals = surfaceNormals(C, planH);
  const sections = selectSections(C);

  const log = planToLog(plan, C);
  const receipt = verifyLog(C, log);
  if (!receipt.accepted) throw new Error(`导出计划自检失败：${JSON.stringify(receipt.firstViolation)}`);

  const planDoc = {
    format: 'relief-milling-plan/1',
    workorderId: C.id,
    generatedAt: new Date().toISOString(),
    coordinateConvention: 'x=横列(0..W-1)向右，y=纵行(0..H-1)；Z 为料高 mm；切层 z 为刀底绝对料高，清单高→低；步=刀心在共边格间移动一次，回程计入预算。',
    grid: { width: C.W, height: C.H, stepXMm: C.dx, stepYMm: C.dy, cellAreaMm2: C.cellArea },
    budgetSteps: C.budget,
    toolOffsetsCells: C.toolOffsets,
    layers: C.layers.map((l, i) => ({ index: i, id: l.id, z: l.z, entry: cellXY(C.entry[i], C.W) })),
    clamps: [...Array(C.W * C.H).keys()].filter(c => C.clamps[c]).map(c => cellXY(c, C.W)),
    solver: { status: plan.status, optimal: plan.optimal ?? false, nodes: plan.nodes ?? null, elapsedMs: plan.elapsedMs ?? null },
    metrics: { volumeRemovedMm3: plan.volumeRemoved, totalSteps: plan.totalSteps, budgetSteps: C.budget, tripCount: plan.trips.length, tieBreak: '体积最大；同量取进给+回程步数最少' },
    trips: plan.trips.map((t, i) => {
      const fp = new Set();
      for (const p of t.path) { const r = placement(C, p, t.layer); if (r.ok) for (const c of r.cells) fp.add(c); }
      return {
        tripNo: i + 1, layerIndex: t.layer, layerId: C.layers[t.layer].id, layerZ: C.layers[t.layer].z,
        entry: cellXY(C.entry[t.layer], C.W), steps: t.path.length - 1,
        path: t.path.map(p => cellXY(p, C.W)),
        footprintCells: [...fp].map(c => cellXY(c, C.W)),
      };
    }),
    residualHeightMm: plan.residual,
    regionCounts: regions.counts,
  };
  jwrite(join(outDir, 'plan.json'), planDoc);
  jwrite(join(outDir, 'machine-log.json'), log);
  jwrite(join(outDir, 'verify.json'), receipt);
  writeText(join(outDir, 'residual.csv'), writeResidualCsv(C, regions, planH, reach));
  jwrite(join(outDir, 'regions.json'), { counts: regions.counts, cells: regions.cells });
  jwrite(join(outDir, 'reach.json'), { reachHeightMm: Array.from(reach.reachH), reachLayers: reach.reachLayers, fit: Array.from(fit) });
  jwrite(join(outDir, 'normals.json'), {
    convention: 'n=normalize(-dz/dx,-dz/dy,1)；gx 用相邻原格中心差分(边界单侧)并除以横格距 dx；gy 除以纵格距 dy；孔格为 null（透明）。',
    stepXMm: C.dx, stepYMm: C.dy, encoding: 'tangent RGB = (n*0.5+0.5)*255',
    normals,
  });
  writeText(join(outDir, 'normal-map.svg'), normalMapSvg(C, normals));

  // 合法但不同的实际件
  const alt = buildAltLog(C, graphs);
  jwrite(join(outDir, 'alt', 'machine-log-alt.json'), alt.log);
  const altEval = evaluateActual(C, alt.log, { residual: plan.residual, totalSteps: plan.totalSteps, volumeRemoved: plan.volumeRemoved });
  jwrite(join(outDir, 'alt', 'evaluation.json'), altEval);

  // 拒收案例
  const rejectCases = [];
  for (const rc of buildRejectCases(C, graphs)) {
    const vr = verifyLog(C, rc.log);
    jwrite(join(outDir, 'rejects', `${rc.name}.json`), { name: rc.name, expect: rc.expect, log: rc.log, receipt: vr });
    rejectCases.push({ name: rc.name, rejection: vr.accepted ? null : vr.firstViolation, accepted: vr.accepted });
  }

  const ctx = { C, plan, receipt, regions, reach, normals, sections, altEval, rejectCases,
    certify: { optimal: plan.optimal ?? false, nodes: plan.nodes ?? null, elapsedMs: plan.elapsedMs ?? null, status: plan.status } };
  writeText(join(outDir, 'report.md'), renderReportMd(ctx));
  writeText(join(outDir, 'report.html'), renderReportHtml(ctx));

  const summary = {
    workorder: C.id, outDir,
    acceptedPlan: receipt.accepted,
    optimal: plan.optimal ?? false, solverStatus: plan.status, nodes: plan.nodes ?? null, elapsedMs: plan.elapsedMs ?? null,
    volumeRemovedMm3: plan.volumeRemoved, totalSteps: plan.totalSteps, budget: C.budget, tripCount: plan.trips.length,
    regionCounts: regions.counts,
    alt: altEval.kind === 'legal-different-piece' ? { actualVolume: altEval.actual.volumeRemoved, actualSteps: altEval.actual.totalSteps, deltaVolume: altEval.delta.volumeRemovedActualMinusPlan } : { rejected: altEval.rejection },
    rejectCases: rejectCases.map(r => ({ name: r.name, code: r.rejection?.code ?? 'ACCEPTED', trip: r.rejection?.trip ?? null, position: r.rejection?.position ?? null, expected: undefined })),
    artifacts: ['plan.json', 'machine-log.json', 'verify.json', 'residual.csv', 'regions.json', 'reach.json', 'normals.json', 'normal-map.svg', 'report.md', 'report.html', 'alt/machine-log-alt.json', 'alt/evaluation.json', 'rejects/*.json'],
  };
  jwrite(join(outDir, 'summary.json'), summary);
  return summary;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0] ?? 'all';
  const here = dirname(fileURLToPath(import.meta.url));
  const defaultWo = resolve(here, '..', 'workorder.demo.json');
  const woPath = resolve(args.wo ?? defaultWo);

  if (cmd === 'all') {
    const outDir = resolve(args.out ?? resolve(here, '..', 'out'));
    const s = runAll(woPath, outDir, { maxNodes: args['max-nodes'] ? Number(args['max-nodes']) : undefined });
    console.log(JSON.stringify(s, null, 2));
    console.log(`\n报告已写入 ${outDir}/report.html 与 report.md`);
    return;
  }
  const C = loadWorkOrder(woPath);
  if (cmd === 'solve') {
    const graphs = buildGraphs(C);
    const plan = solvePlan(C, graphs);
    const outDir = resolve(args.out ?? resolve(here, '..', 'out'));
    ensureDir(outDir);
    jwrite(join(outDir, 'plan.json'), { metrics: { volumeRemoved: plan.volumeRemoved, totalSteps: plan.totalSteps }, status: plan.status, trips: plan.trips, residual: plan.residual });
    console.log(`solve ${plan.status} vol=${plan.volumeRemoved.toFixed(3)} steps=${plan.totalSteps}/${C.budget} trips=${plan.trips.length}`);
    return;
  }
  if (cmd === 'verify') {
    const log = JSON.parse(readFileSync(resolve(args.log), 'utf8'));
    const r = verifyLog(C, log);
    console.log(JSON.stringify(r, null, 2));
    process.exit(r.accepted ? 0 : 2);
  }
  if (cmd === 'evaluate') {
    const log = JSON.parse(readFileSync(resolve(args.log), 'utf8'));
    const planDoc = JSON.parse(readFileSync(resolve(args.plan), 'utf8'));
    const planResult = { residual: planDoc.residualHeightMm ?? planDoc.residual, totalSteps: planDoc.metrics?.totalSteps ?? planDoc.totalSteps, volumeRemoved: planDoc.metrics?.volumeRemovedMm3 ?? planDoc.volumeRemoved };
    console.log(JSON.stringify(evaluateActual(C, log, planResult), null, 2));
    return;
  }
  console.error(`未知命令 ${cmd}；可用：all | solve | verify | evaluate`);
  process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
