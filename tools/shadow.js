#!/usr/bin/env node
// 硬影反推 · 工单烘焙 CLI
//
// 用法：
//   node tools/shadow.js <工单.json 或 工单目录> [--out 输出目录]
//       [--cell-px 24] [--new-light 'top:1.0']...
//
// 退出码：0 成功并写出校样产物；2 尺规/观测冲突（写 conflict.json，停烘）；
//         1 用法或文件错误。

import {readFileSync, writeFileSync, mkdirSync, statSync, existsSync} from 'node:fs';
import {resolve, dirname, join, basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {runWorkOrder, probeCsv} from '../domain/shadow/proof.js';
import {encodePng, decodePng} from './png-codec.js';

function parseArgs(argv) {
  const opts = {newLights: []};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--out') opts.out = argv[++i];
    else if (arg.startsWith('--out=')) opts.out = arg.slice('--out='.length);
    else if (arg === '--cell-px') opts.cellPx = Number(argv[++i]);
    else if (arg.startsWith('--cell-px=')) opts.cellPx = Number(arg.slice('--cell-px='.length));
    else if (arg === '--new-light') opts.newLights.push(parseCliLight(argv[++i]));
    else if (arg.startsWith('--new-light=')) opts.newLights.push(parseCliLight(arg.slice('--new-light='.length)));
    else if (arg === '--json') opts.json = true;
    else positional.push(arg);
  }
  opts.orderPath = positional[0];
  return opts;
}

// 允许 'top:1.0'、'right=0.5'、'NW:1.2' 或完整 JSON 对象，
// 以及 'az=135,el=35' 任意方位灯。
function parseCliLight(spec) {
  if (spec == null) throw new Error('--new-light 需要一个灯规格。');
  const text = String(spec).trim();
  if (text.startsWith('{')) return JSON.parse(text);
  if (/^az\s*[=:]\s*[\d.-]+\s*,\s*el\s*[=:]\s*[\d.-]+$/i.test(text)) {
    const az = Number(text.match(/az\s*[=:]\s*([\d.-]+)/i)[1]);
    const el = Number(text.match(/el\s*[=:]\s*([\d.-]+)/i)[1]);
    return {id: `cli-az${az}-el${el}`, azimuth: az, elevation: el};
  }
  const m = text.match(/^([A-Za-z一-龥-]+)\s*[=:]\s*([\d.-]+)$/);
  if (m) {
    const rise = Number(m[2]);
    return {id: `cli-${m[1]}-${rise}`, from: m[1], riseMm: rise};
  }
  // 只有来向：每步升高默认 1 mm（工单内 newLights 可显式给出）。
  return {id: `cli-${text}`, from: text, riseMm: 1};
}

function loadRgba(path) {
  return decodePng(readFileSync(path));
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts.orderPath) {
    process.stdout.write(`起棱工坊 · 硬影反推烘焙\n\n` +
      `用法: node tools/shadow.js <workorder.json|工单目录> [--out DIR] [--cell-px N] [--new-light '来向:每步升高']...\n\n` +
      `示例:\n  node tools/shadow.js examples/hard-shadow/workorder.json\n` +
      `  node tools/shadow.js wo/ --new-light 'bottom:1.0' --new-light 'az=200,el=40'\n`);
    return 0;
  }

  let orderFile = resolve(opts.orderPath);
  try {
    if (statSync(orderFile).isDirectory()) orderFile = join(orderFile, 'workorder.json');
  } catch {
    process.stderr.write(`找不到工单路径：${opts.orderPath}\n`);
    return 1;
  }
  if (!existsSync(orderFile)) {
    process.stderr.write(`找不到工单文件：${orderFile}\n`);
    return 1;
  }
  const baseDir = dirname(orderFile);
  let raw;
  try {
    raw = JSON.parse(readFileSync(orderFile, 'utf8'));
  } catch (err) {
    process.stderr.write(`工单 JSON 解析失败：${err.message}\n`);
    return 1;
  }

  const images = {};
  try {
    if (raw.outline) {
      const outlinePath = resolve(baseDir, raw.outline);
      images.outline = loadRgba(outlinePath);
    }
    if (Array.isArray(raw.lights)) {
      images.photos = raw.lights.map(light => {
        if (light && typeof light === 'object' && light.photo &&
            (light.labels == null && light.marks == null && light.gridLabels == null)) {
          return loadRgba(resolve(baseDir, light.photo));
        }
        return null;
      });
    }
  } catch (err) {
    process.stderr.write(`图像读取/解码失败：${err.message}\n`);
    return 1;
  }

  const outDir = resolve(opts.out ?? join(baseDir, 'shadow-out'));
  mkdirSync(outDir, {recursive: true});

  const result = runWorkOrder(raw, images, {cellPx: opts.cellPx, newLights: opts.newLights});

  if (!result.ok) {
    const conflictFile = join(outDir, 'conflict.json');
    writeFileSync(conflictFile, JSON.stringify(result.conflict, null, 2) + '\n', 'utf8');
    process.stderr.write(`\n[停烘] ${result.conflict.message}\n`);
    if (result.conflict.kind === 'ruler' && result.conflict.rulerConflicts?.length) {
      for (const c of result.conflict.rulerConflicts) {
        process.stderr.write(`  尺规冲突: ${c.type} ${JSON.stringify(c.cells)} 高差 ${c.diffMm} > 上限 ${c.edgeMaxDiffMm} mm\n`);
      }
    }
    if (result.conflict.core?.length) {
      for (const g of result.conflict.core.slice(0, 12)) {
        process.stderr.write(`  冲突观测: 灯 ${g.lightId}(${g.direction ?? '?'}) 格 [${g.r},${g.c}] ${g.label}（候选挡光 ${g.candidateBlockers}）\n`);
      }
    }
    process.stderr.write(`冲突报告已写入：${conflictFile}\n未生成任何校样贴图（停烘）。\n`);
    return 2;
  }

  const {report, artifacts} = result;
  for (const art of artifacts) {
    const png = encodePng(art);
    writeFileSync(join(outDir, art.filename), png);
  }
  writeFileSync(join(outDir, 'solution.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  writeFileSync(join(outDir, 'probe.csv'), probeCsv(report), 'utf8');

  process.stdout.write(`\n硬影反推完成：工单 ${report.workOrderId}（${report.grid.rows}×${report.grid.cols} 格，` +
    `格距 ${report.grid.dxMm}×${report.grid.dyMm} mm）\n`);
  process.stdout.write(`轮廓内实格 ${report.summary.insideCells}；高度确定 ${report.summary.determinedCells}，` +
    `合法面中未确定 ${report.summary.ambiguousCells}。\n`);
  process.stdout.write(`校样取总高最小合法面：总高 ${report.summary.totalHeightMm} mm。\n`);
  for (const c of report.observationCheck) {
    process.stdout.write(`  观测复核 灯 ${c.lightId}: ${c.matched}/${c.checked} 一致${c.consistent ? ' ✓' : `，不一致 ${c.mismatches.length}`}\n`);
  }
  for (const n of report.newLightReports) {
    if (n.counts) {
      process.stdout.write(`  新灯 ${n.lightId}(${n.direction}): 稳定亮 ${n.counts.stableLit}，稳定影 ${n.counts.stableShadow}，` +
        `其它合法面会变 ${n.counts.mixed}；稿 ${n.draft}，稳定性图 ${n.ambiguityMap}\n`);
    } else {
      process.stdout.write(`  新灯 ${n.lightId}(${n.direction}): 任意方位渲染稿 ${n.draft}（不做合法集逐格分类）\n`);
    }
  }
  process.stdout.write(`\n产物目录：${outDir}\n`);
  process.stdout.write(`  solution.json / probe.csv\n`);
  process.stdout.write(`  height-map.png（8 位高度） normals-map.png（物理格距法线）\n`);
  for (const a of report.artifacts) process.stdout.write(`  ${a.filename} (${a.width}×${a.height})\n`);
  for (const notice of report.notices) process.stdout.write(`  提示：${notice}\n`);
  return 0;
}

// 仅在被直接执行时运行（被 check 脚本 import 时不触发）。
const invokedPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedPath && invokedPath === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}

export {main, parseCliLight};
