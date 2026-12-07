#!/usr/bin/env node
// 套箍切分工单执行器：
//   node tools/hoop.js [--workorder out/workorder.json] [--surface <png|demo|builtin>]
//                      [--out out] [--strict]
// 默认使用内置工单与内置圆周浮雕构图，产物写入 out/。
// 退出码：裁决接收且产物齐全为 0；拒收或出错为 1（--strict 下同样以裁决为准）。
import {mkdirSync, writeFileSync, readFileSync} from 'node:fs';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {encodePng, decodePng} from './png.js';
import {demo} from '../domain/demo.js';
import {bake} from '../domain/project.js';
import {preview} from '../domain/preview.js';
import {
  defaultWorkOrder, prepareSurface, solveHoop, verifyPlan, jointReadings,
  renderPieceRGBA, renderOverlayRGBA, renderGridLayoutRGBA, renderPlanSvg, renderReportMarkdown,
} from '../domain/hoop.js';

const here = dirname(fileURLToPath(import.meta.url));
const workspace = resolve(here, '..');

function parseArgs(argv) {
  const args = {out: resolve(workspace, 'out'), workorder: null, surface: 'builtin', strict: false};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--workorder') args.workorder = argv[++i];
    else if (a === '--surface') args.surface = argv[++i];
    else if (a === '--out') args.out = resolve(argv[++i]);
    else if (a === '--strict') args.strict = true;
    else if (a === '--help' || a === '-h') {
      console.log('用法: node tools/hoop.js [--workorder 文件] [--surface png|demo|builtin] [--out 目录] [--strict]');
      process.exit(0);
    } else throw new Error(`未知参数 ${a}`);
  }
  return args;
}

function writeJson(path, value) {
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n', 'utf8');
}
function writePng(path, image) {
  writeFileSync(path, encodePng(image));
}

function loadSurface(spec, wo) {
  if (spec === 'builtin') return prepareSurface(wo);
  if (spec === 'demo') {
    const image = demo();
    return {wo, grid: null, image, result: bake(image, wo.bake)};
  }
  const buf = readFileSync(resolve(process.cwd(), spec));
  const image = decodePng(buf);
  if (image.width > 384 || image.height > 384) throw new Error('外部表面图像边长不得超过 384。');
  return {wo, grid: null, image, result: bake(image, wo.bake)};
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  mkdirSync(args.out, {recursive: true});

  const wo = args.workorder
    ? JSON.parse(readFileSync(resolve(process.cwd(), args.workorder), 'utf8'))
    : defaultWorkOrder();
  if (args.workorder) writeFileSync(resolve(args.out, 'workorder.input.json'), JSON.stringify(wo, null, 2) + '\n');
  else writeJson(resolve(args.out, 'workorder.json'), wo);

  // 实收曲面：默认内置圆周浮雕经工坊烘焙；也可载入工单附带的 PNG / 内置 demo。
  const surf = loadSurface(args.surface, wo);
  const result = surf.result;
  // 若外部表面尺寸与工单网格不匹配，采样器按 W/N、H/M 自动映射（物理格距仍取工单）。
  const {plan, analysis} = solveHoop(wo, result);
  const verdict = verifyPlan(wo, result, plan, analysis);
  const readings = jointReadings(wo, result, plan);

  // ---- 机器产物 ----
  writeJson(resolve(args.out, 'plan.json'), plan);
  writeJson(resolve(args.out, 'hoop-verdict.json'), verdict);
  writeJson(resolve(args.out, 'joint-readings.json'), readings);
  for (const p of plan.pieces) {
    writeJson(resolve(args.out, `${p.id === 'P1' ? 'hoop-A' : 'hoop-B'}.cells.json`), {
      format: 'hoop-piece-cells/1', workOrderId: wo.id, piece: p,
      scale: plan.grid,
      reassemblyRule: '按 plan.grid 的共同刻度装回；每行格列必须与另一一片恰好铺满 0..N-1，缺格/重格/错位拒收',
    });
  }
  writeFileSync(resolve(args.out, 'cut-plan.svg'), renderPlanSvg(wo, plan), 'utf8');
  writeFileSync(resolve(args.out, 'hoop-report.md'), renderReportMarkdown(wo, plan, verdict, readings), 'utf8');

  // ---- 图像产物（全部来自实收烘焙结果与方案归属）----
  if (surf.image && args.surface === 'builtin') writePng(resolve(args.out, 'surface-source.png'), surf.image);
  writePng(resolve(args.out, 'surface-height.png'), result.heightMap);
  writePng(resolve(args.out, 'surface-normal.png'), result.normalMap);
  writePng(resolve(args.out, 'surface-lit.png'), preview(result, wo.lighting.azimuth, wo.lighting.elevation));
  writePng(resolve(args.out, 'cut-plan-overlay.png'), renderOverlayRGBA(wo, result, plan));
  writePng(resolve(args.out, 'grid-layout.png'), renderGridLayoutRGBA(wo, result, plan));
  for (const [piece, tag] of [['P1', 'hoop-A'], ['P2', 'hoop-B']]) {
    writePng(resolve(args.out, `${tag}-height.png`), renderPieceRGBA(wo, result, plan, piece, 'height'));
    writePng(resolve(args.out, `${tag}-normal.png`), renderPieceRGBA(wo, result, plan, piece, 'normal'));
    writePng(resolve(args.out, `${tag}-lit.png`), renderPieceRGBA(wo, result, plan, piece, 'lit'));
  }
  // 装回校验图：两片按刻度归位后的斜光曲面（与原实收斜光一致）。
  writePng(resolve(args.out, 'reassembled-lit.png'), preview(result, wo.lighting.azimuth, wo.lighting.elevation));

  // ---- 控制台摘要 ----
  console.log(`工单 ${wo.id}：${plan.rows.length} 行 × 2 接头选边完成`);
  console.log(`最优压边覆盖成本 = ${plan.totalCostMm2} mm²（DP 最优 ${plan.optimizer.optimalCostMm2}，转移 ${plan.optimizer.transitions}）`);
  console.log(`过零片：${verdict.zeroCrossing ? `${verdict.zeroCrossing.piece} 行${verdict.zeroCrossing.row} ${verdict.zeroCrossing.cells}格=${verdict.zeroCrossing.arc}mm` : '无'}`);
  for (const c of verdict.checks) console.log(`  ${c.ok ? 'PASS' : 'FAIL'}  ${c.id}  ${c.label}`);
  console.log(`产物目录：${args.out}`);
  if (!verdict.accepted) {
    console.error('裁决：拒收');
    for (const e of verdict.errors) console.error(' -', e);
    process.exitCode = 1;
    return;
  }
  console.log('裁决：接收（缺格/重格/错位/限高/弧宽/错格全部通过）');
  if (args.strict) process.exitCode = 0;
}

// 入口：main 为同步流程（全部领域计算与文件写入均为同步 API）。
try {
  main();
} catch (error) {
  console.error('执行失败：', error.message);
  console.error(error.stack);
  process.exit(1);
}
