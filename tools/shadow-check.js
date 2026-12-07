// 硬影反推 · 自检：
//   1) 极小网格上用独立暴力枚举（全部档位组合）核对求解器的合法极值、
//      确定性判定、最小总高校样与新灯逐格稳定性分类；
//   2) 随机较大样例的往返：真面生成硬影标签 -> 求解 -> 校样合法、
//      已确定格必等于真面、真值落在极值区间；
//   3) 尺规 / 观测冲突与诊断核；
//   4) PNG 编解码与 CLI 端到端（含轮廓图、照片分类、冲突退出码）；
//   5) 物理格距法线数学。
// 运行：node tools/shadow-check.js   （或 npm run check -- shadow）

import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, readFileSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {runWorkOrder, probeCsv} from '../domain/shadow/proof.js';
import {normalizeOrder} from '../domain/shadow/contract.js';
import {physicalNormals, simulateLabelsScaled, physicalShadowMask, heightsMm} from '../domain/shadow/geometry.js';
import {encodePng, decodePng} from './png-codec.js';

const CLI = join(fileURLToPath(import.meta.url), '..', 'shadow.js');
const CHECK_FILE = fileURLToPath(import.meta.url);

function cartesian(arrays) {
  let out = [[]];
  for (const arr of arrays) {
    const next = [];
    for (const prefix of out) for (const v of arr) next.push([...prefix, v]);
    out = next;
  }
  return out;
}

// 独立 oracle：直接按工单语义逐格判影（定点整数），不调用生产模拟器。
function oracleLabel(h, order, light, r, c) {
  const {rows, cols, inside} = order;
  const dr = light.step.dr, dc = light.step.dc, rise = light.riseScaled;
  let k = 0;
  for (;;) {
    k += 1;
    const rr = r + dr * k, cc = c + dc * k;
    if (rr < 0 || rr >= rows || cc < 0 || cc >= cols) break;
    const id = rr * cols + cc;
    if (inside[id] && h[id] > h[r * cols + c] + k * rise) return 'shadow';
  }
  return 'lit';
}

function oracleLegalSurfaces(order, labelSpecs) {
  const {rows, cols, inside, measAt} = order;
  const N = rows * cols;
  // 与求解器相同的变量域：实测单值 > 轮廓外 0 > 高度档。
  const domains = [];
  const freeIds = [];
  for (let id = 0; id < N; id++) {
    if (measAt[id] >= 0) domains.push([measAt[id]]);
    else if (!inside[id]) domains.push([0]);
    else { domains.push(order.tiersScaled); freeIds.push(id); }
  }
  const combos = cartesian(freeIds.map(() => order.tiersScaled));
  const fixed = new Array(N);
  for (let id = 0; id < N; id++) if (domains[id].length === 1) fixed[id] = domains[id][0];
  const legal = [];
  for (const combo of combos) {
    const h = fixed.slice();
    freeIds.forEach((id, k) => { h[id] = combo[k]; });
    // 共边高差
    let edgeOk = true;
    for (let r = 0; r < rows && edgeOk; r++) for (let c = 0; c < cols && edgeOk; c++) {
      const id = r * cols + c;
      if (!inside[id]) continue;
      if (c + 1 < cols && inside[id + 1] && Math.abs(h[id] - h[id + 1]) > order.edgeScaled) edgeOk = false;
      if (r + 1 < rows && inside[id + cols] && Math.abs(h[id] - h[id + cols]) > order.edgeScaled) edgeOk = false;
    }
    if (!edgeOk) continue;
    // 全部观测
    let obsOk = true;
    for (const spec of labelSpecs) {
      const light = order.lights.find(l => l.id === spec.lightId);
      for (const [r, c, want] of spec.cells) {
        const got = oracleLabel(h, order, light, r, c);
        if (got !== want) { obsOk = false; break; }
      }
      if (!obsOk) break;
    }
    if (obsOk) legal.push(h);
  }
  return legal;
}

function tokenLabelsFromOracle(trueH, order, light, unknownRate = 0, rng = null) {
  const {rows, cols} = order;
  const mat = [];
  for (let r = 0; r < rows; r++) {
    const row = [];
    for (let c = 0; c < cols; c++) {
      let label = oracleLabel(trueH, order, light, r, c);
      if (unknownRate && rng && rng() < unknownRate) label = 'unknown';
      row.push(label);
    }
    mat.push(row);
  }
  return mat;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function runCli(orderPath, outDir, extraArgs = []) {
  return spawnSync(process.execPath, [CLI, orderPath, '--out', outDir, ...extraArgs], {encoding: 'utf8'});
}

export function shadowCheck() {
  // ---------------------------------------------------------------
  // T1：3×3 全实格，暴力枚举 3^9 张面，逐项核对。
  // ---------------------------------------------------------------
  {
    const R = 3, C = 3;
    const trueMm = [0, 2, 0, 1, 2, 1, 0, 1, 0];
    const raw0 = {
      id: 't1', rows: R, cols: C, dxMm: 2, dyMm: 2,
      tiers: [0, 1, 2], edgeMaxDiffMm: 2,
      lights: [
        {id: 'N', from: 'top', riseMm: 0},
        {id: 'W', from: 'left', riseMm: 1},
      ],
      newLights: [{id: 'S', from: 'bottom', riseMm: 0}],
    };
    const order = normalizeOrder(raw0, {});
    assert.equal(order.scale, 1);
    const trueScaled = trueMm.slice();
    const labelSpecs = [];
    raw0.lights.forEach((l, i) => {
      const light = order.lights[i];
      const mat = tokenLabelsFromOracle(trueScaled, order, light);
      raw0.lights[i].labels = mat;
      const cells = [];
      mat.forEach((row, r) => row.forEach((label, c) => { if (label !== 'unknown') cells.push([r, c, label]); }));
      labelSpecs.push({lightId: l.id, cells});
    });

    const legal = oracleLegalSurfaces(order, labelSpecs);
    assert.ok(legal.length > 0, 'T1 oracle 应至少有一张合法面（真面）');
    assert.ok(legal.some(h => h.every((v, i) => v === trueScaled[i])), 'T1 真面必须在合法集合中');

    const res = runWorkOrder(raw0, {});
    assert.equal(res.ok, true, `T1 求解应成功：${JSON.stringify(res.conflict)}`);
    const {report} = res;
    assert.equal(report.format, 'qiling-shadow-proof/1');
    for (const c of report.observationCheck) assert.equal(c.consistent, true, `T1 ${c.lightId} 观测复核一致`);

    // 最小总高。
    const minSum = Math.min(...legal.map(h => h.reduce((a, b) => a + b, 0)));
    assert.equal(report.summary.totalHeightScaled, minSum, 'T1 校样总高必须等于暴力最小总高');
    const proofSum = report.surface.flat().reduce((a, b) => a + Math.round(b), 0);
    assert.equal(proofSum, minSum, 'T1 surface 矩阵总高与报告一致');

    // 逐格极值与确定性。
    for (let id = 0; id < R * C; id++) {
      const vals = legal.map(h => h[id]);
      const mn = Math.min(...vals), mx = Math.max(...vals);
      const cell = report.cells[id];
      assert.equal(Math.round(cell.minMm), mn, `T1 格 ${id} 合法最小值`);
      assert.equal(Math.round(cell.maxMm), mx, `T1 格 ${id} 合法最大值`);
      assert.equal(cell.determined, mn === mx, `T1 格 ${id} 确定性标志`);
      assert.ok(cell.heightMm >= cell.minMm - 1e-9 && cell.heightMm <= cell.maxMm + 1e-9, `T1 校样格 ${id} 在极值区间`);
    }

    // 新灯稳定性分类。
    const newCheck = report.newLightReports[0];
    assert.equal(newCheck.lightId, 'S');
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
      const id = r * C + c;
      const labels = new Set(legal.map(h => oracleLabel(h, order, order.newLights[0], r, c)));
      const expected = labels.size === 2 ? 'mixed' : [...labels][0] === 'shadow' ? 'stableShadow' : 'stableLit';
      assert.equal(newCheck.cells[id].legal, expected, `T1 新灯格 [${r},${c}] 分类`);
    }
    assert.ok(newCheck.counts.mixed >= 0);
    // CSV 探针。
    const csv = probeCsv(report);
    assert.equal(csv.split('\n').filter(Boolean).length, R * C + 1);
    console.log('通过 T1 暴力 oracle 核对（合法面', legal.length, '张；最小总高', minSum, '）');
  }

  // ---------------------------------------------------------------
  // T1b：带透明轮廓掩码 + 实测高的小网格（暴力核对）。
  // ---------------------------------------------------------------
  {
    const R = 2, C = 4;
    const inside = [
      [1, 1, 1, 0],
      [1, 1, 1, 1],
    ];
    const raw = {
      id: 't1b', rows: R, cols: C, dxMm: 1.5, dyMm: 2.5,
      tiers: [0, 1, 2], edgeMaxDiffMm: 1,
      inside,
      measurements: {'1,3': 2},
      lights: [{id: 'D', from: 'diag-tl', riseMm: 0.5}],
      newLights: [{id: 'DR', from: 'top-right', riseMm: 0.5}],
    };
    const order = normalizeOrder(raw, {});
    assert.equal(order.insideCount, 7);
    // 实测格 (1,3) 在轮廓内且固定 2；尺度由 0.5/1.5? dx 不参与尺度；rise 0.5 -> scale10。
    assert.equal(order.measAt[1 * C + 3], 20);
    const trueScaled = new Array(R * C).fill(0);
    const trueMm = [1, 0, 1, 0, 0, 1, 2, 2];
    trueMm.forEach((v, id) => { trueScaled[id] = v * order.scale; });
    const light = order.lights[0];
    const mat = tokenLabelsFromOracle(trueScaled, order, light);
    raw.lights[0].labels = mat;
    const labelSpecs = [{lightId: 'D', cells: mat.flatMap((row, r) => row.map((label, c) => [r, c, label]).filter(([, , l]) => l !== 'unknown'))}];
    const legal = oracleLegalSurfaces(order, labelSpecs);
    assert.ok(legal.length > 0, 'T1b 应有合法面');
    const res = runWorkOrder(raw, {});
    assert.equal(res.ok, true, `T1b 求解成功：${JSON.stringify(res.conflict)}`);
    const rep = res.report;
    for (let id = 0; id < R * C; id++) {
      const vals = legal.map(h => h[id]);
      const mn = Math.min(...vals) / order.scale, mx = Math.max(...vals) / order.scale;
      const cell = rep.cells[id];
      assert.ok(Math.abs(cell.minMm - mn) < 1e-9, `T1b 格 ${id} min ${cell.minMm} != ${mn}`);
      assert.ok(Math.abs(cell.maxMm - mx) < 1e-9, `T1b 格 ${id} max ${cell.maxMm} != ${mx}`);
      assert.equal(cell.determined, mn === mx, `T1b 格 ${id} determined`);
    }
    // 实测格必须确定为 2。
    assert.equal(rep.cells[1 * C + 3].determined, true);
    assert.equal(rep.cells[1 * C + 3].heightMm, 2);
    // 轮廓外格恒为 0 且确定。
    assert.equal(rep.cells[0 * C + 3].inside, false);
    assert.equal(rep.cells[0 * C + 3].heightMm, 0);
    assert.equal(rep.cells[0 * C + 3].determined, true);
    console.log('通过 T1b 轮廓掩码+实测核对（合法面', legal.length, '张）');
  }

  // ---------------------------------------------------------------
  // T2：随机 6×7 往返，检查性能与“确定即真值”。
  // ---------------------------------------------------------------
  {
    const rng = mulberry32(20261207);
    const R = 6, C = 7;
    const inside = new Uint8Array(R * C);
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
      const e = ((r - 2.5) / 2.7) ** 2 + ((c - 3) / 3.3) ** 2;
      inside[r * C + c] = e <= 1 ? 1 : 0;
    }
    const trueMm = new Array(R * C).fill(0);
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
      if (!inside[r * C + c]) continue;
      const mound = 3.2 * Math.exp(-(((r - 2.6) ** 2) / 5.5 + ((c - 3.1) ** 2) / 9));
      trueMm[r * C + c] = Math.max(0, Math.min(4, Math.round(1 + mound + (rng() - 0.5))));
    }
    // 校验真面满足共边上限 2。
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
      const id = r * C + c;
      if (!inside[id]) continue;
      if (c + 1 < C && inside[id + 1]) assert.ok(Math.abs(trueMm[id] - trueMm[id + 1]) <= 2);
      if (r + 1 < R && inside[id + C]) assert.ok(Math.abs(trueMm[id] - trueMm[id + C]) <= 2);
    }
    const raw = {
      id: 't2-random', rows: R, cols: C, dxMm: 2.0, dyMm: 2.0,
      tiers: [0, 1, 2, 3, 4], edgeMaxDiffMm: 2,
      inside: Array.from({length: R}, (_, r) => Array.from(inside.subarray(r * C, (r + 1) * C))),
      measurements: [],
      lights: [
        {id: 'N', from: 'top', riseMm: 1.0},
        {id: 'W', from: 'left', riseMm: 0.5},
        {id: 'NW', from: 'top-left', riseMm: 0.75},
        {id: 'S', from: 'bottom', riseMm: 1.25},
      ],
      newLights: [
        {id: 'NE', from: 'top-right', riseMm: 0.6},
        {id: 'E', from: 'right', riseMm: 0.9},
      ],
    };
    const order = normalizeOrder(raw, {});
    const trueScaled = trueMm.map(v => v * order.scale);
    const codeOf = label => ({lit: 1, shadow: 2, unknown: 0}[label]);
    for (let i = 0; i < raw.lights.length; i++) {
      const light = order.lights[i];
      const mat = tokenLabelsFromOracle(trueScaled, order, light, 0.12, rng);
      raw.lights[i].labels = mat;
    }
    // 加两个实测。
    const insideIds = [...inside.keys()].filter(id => inside[id]);
    const m1 = insideIds[2], m2 = insideIds[insideIds.length - 3];
    raw.measurements = {
      [`${Math.floor(m1 / C)},${m1 % C}`]: trueMm[m1],
      [`${Math.floor(m2 / C)},${m2 % C}`]: trueMm[m2],
    };

    const t0 = Date.now();
    const res = runWorkOrder(raw, {});
    const ms = Date.now() - t0;
    assert.equal(res.ok, true, `T2 求解成功：${JSON.stringify(res.conflict)}`);
    assert.ok(ms < 30000, `T2 求解耗时 ${ms}ms 应 < 30s`);
    for (const c of res.report.observationCheck) assert.equal(c.consistent, true, `T2 ${c.lightId} 一致`);
    let determined = 0;
    for (let id = 0; id < R * C; id++) {
      const cell = res.report.cells[id];
      if (!inside[id]) continue;
      assert.ok(trueMm[id] >= cell.minMm - 1e-9 && trueMm[id] <= cell.maxMm + 1e-9, `T2 真值 [${Math.floor(id / C)},${id % C}] 在区间内`);
      if (cell.determined) {
        determined++;
        assert.equal(cell.heightMm, trueMm[id], `T2 确定格 [${Math.floor(id / C)},${id % C}] 必等于真值`);
      }
    }
    // 多灯联合应能确定相当一部分格（含两个实测）。
    assert.ok(determined >= 2, `T2 至少确定实测格，实际 ${determined}`);
    for (const n of res.report.newLightReports) assert.ok(n.counts !== null, `T2 新灯 ${n.lightId} 有分类`);
    console.log(`通过 T2 随机往返（${R}×${C}，实格 ${insideIds.length}，确定 ${determined}，耗时 ${ms}ms）`);
  }

  // ---------------------------------------------------------------
  // T3：冲突报告。
  // ---------------------------------------------------------------
  {
    // T3a 尺规：相邻实测高差超过共边上限。
    const raw = {id: 'c-ruler', rows: 2, cols: 2, dxMm: 1, dyMm: 1, tiers: [0, 1, 2, 3, 4],
      edgeMaxDiffMm: 2, measurements: {'0,0': 0, '0,1': 5},
      lights: [{id: 'L', from: 'top', riseMm: 1, labels: Array(4).fill('unknown')}]};
    const res = runWorkOrder(raw, {});
    assert.equal(res.ok, false);
    assert.equal(res.conflict.kind, 'ruler');
    assert.ok(res.conflict.rulerConflicts?.length >= 1);
    console.log('通过 T3a 尺规冲突（实测共边超上限）');

    // T3b 观测：单行网格标影但沿来向无候选。
    const raw2 = {id: 'c-empty', rows: 1, cols: 4, dxMm: 1, dyMm: 1, tiers: [0], edgeMaxDiffMm: 0,
      lights: [{id: 'N', from: 'top', riseMm: 0,
        labels: [['lit', 'lit', 'shadow', 'lit']]}]};
    const res2 = runWorkOrder(raw2, {});
    assert.equal(res2.ok, false);
    assert.equal(res2.conflict.kind, 'observations');
    assert.ok(res2.conflict.core.some(g => g.r === 0 && g.c === 2 && g.candidateBlockers === 0));
    console.log('通过 T3b 观测冲突（无候选挡光）');

    // T3c 观测循环矛盾：两灯要求 h00>h10 且 h10>h00。
    const raw3 = {id: 'c-cycle', rows: 2, cols: 2, dxMm: 1, dyMm: 1, tiers: [0, 1], edgeMaxDiffMm: 10,
      lights: [
        {id: 'N', from: 'top', riseMm: 0, labels: [['unknown', 'unknown'], ['shadow', 'unknown']]},
        {id: 'S', from: 'bottom', riseMm: 0, labels: [['shadow', 'unknown'], ['unknown', 'unknown']]},
      ]};
    const res3 = runWorkOrder(raw3, {});
    assert.equal(res3.ok, false);
    assert.equal(res3.conflict.kind, 'observations');
    assert.ok(res3.conflict.core.length >= 2, `冲突核应含两灯焦点，实际 ${res3.conflict.core.length}`);
    console.log('通过 T3c 观测循环冲突核（', res3.conflict.core.length, '个组）');

    // T3d 非法尺规参数。
    const res4 = runWorkOrder({id: 'c-param', rows: 3, cols: 3, dxMm: 0, dyMm: 1, tiers: [0, 1],
      edgeMaxDiffMm: 1, lights: []}, {});
    assert.equal(res4.ok, false);
    assert.equal(res4.conflict.kind, 'ruler');

    // T3e 无法识别的标注。
    const res5 = runWorkOrder({id: 'c-label', rows: 1, cols: 2, dxMm: 1, dyMm: 1, tiers: [0, 1],
      edgeMaxDiffMm: 1, lights: [{id: 'L', from: 'left', riseMm: 1, labels: [['??', 'lit']]}]}, {});
    assert.equal(res5.ok, false);
    assert.equal(res5.conflict.kind, 'observations');
    console.log('通过 T3d/e 参数与标注错误分类');
  }

  // ---------------------------------------------------------------
  // T4：PNG 编解码 + CLI 端到端。
  // ---------------------------------------------------------------
  {
    const rgba = {width: 4, height: 3, data: new Uint8ClampedArray(4 * 3 * 4)};
    for (let i = 0; i < 4 * 3; i++) {
      rgba.data[i * 4] = (i * 7) % 256;
      rgba.data[i * 4 + 1] = (i * 13) % 256;
      rgba.data[i * 4 + 2] = (i * 29) % 256;
      rgba.data[i * 4 + 3] = i % 3 === 0 ? 0 : 255;
    }
    const png = encodePng(rgba);
    assert.ok(Buffer.isBuffer(png) && png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])));
    const back = decodePng(png);
    assert.equal(back.width, 4); assert.equal(back.height, 3);
    assert.deepEqual(Array.from(back.data), Array.from(rgba.data));
    // 灰度往返。
    const gray = {width: 5, height: 2, data: new Uint8Array([0, 51, 102, 170, 255, 255, 200, 128, 64, 10]), channels: 1};
    const grayBack = decodePng(encodePng(gray));
    assert.equal(grayBack.data.length, 5 * 2 * 4);
    assert.deepEqual(Array.from({length: gray.data.length}, (_, i) => grayBack.data[i * 4]), Array.from(gray.data));
    console.log('通过 T4a PNG 编解码往返');

    const dir = mkdtempSync(join(tmpdir(), 'shadow-cli-'));
    // 轮廓图 3×3：右上角格透明（采样 alpha 阈值 128 -> 轮廓外）。
    const outline = {width: 3, height: 3, data: new Uint8ClampedArray(9 * 4)};
    for (let id = 0; id < 9; id++) {
      const r = Math.floor(id / 3), c = id % 3;
      const a = (r === 0 && c === 2) ? 0 : 255;
      outline.data[id * 4] = 200; outline.data[id * 4 + 1] = 160; outline.data[id * 4 + 2] = 90; outline.data[id * 4 + 3] = a;
    }
    writeFileSync(join(dir, 'outline.png'), encodePng(outline));
    // 用一张满足共边上限的真面生成两灯标签，保证工单自洽（T1 已独立验证语义）。
    const baseWo = {
      id: 'cli-e2e', rows: 3, cols: 3, dxMm: 2, dyMm: 2,
      tiers: [0, 1, 2, 3], edgeMaxDiffMm: 2,
      outline: 'outline.png',
      lights: [
        {id: 'photo', from: 'left', riseMm: 0.5, photo: 'photo-L.png'},
        {id: 'inline', from: 'top', riseMm: 1},
      ],
      newLights: [{id: 'manual-new', from: 'bottom-right', riseMm: 0.75}],
    };
    const previewOrder = normalizeOrder(baseWo, {outline});
    const trueMmE2e = [0, 2, 0, 1, 3, 2, 0, 1, 2]; // (0,2) 轮廓外，高度置 0
    const trueScaledE2e = trueMmE2e.map(v => v * previewOrder.scale);
    const codeToToken = code => ['unknown', 'lit', 'shadow'][code];
    const photoCodes = simulateLabelsScaled(trueScaledE2e, previewOrder, previewOrder.lights[0]);
    const inlineCodes = simulateLabelsScaled(trueScaledE2e, previewOrder, previewOrder.lights[1]);
    // 照片：白=亮(240)、黑=影(10)、灰=未判(128)；把轮廓外角 (0,2) 刻意标灰。
    const photo = {width: 3, height: 3, data: new Uint8ClampedArray(9 * 4)};
    const photoVals = Array.from(photoCodes, code => code === 2 ? 10 : code === 1 ? 240 : 128);
    photoVals[2] = 128;
    photoVals.forEach((v, id) => { photo.data[id * 4] = v; photo.data[id * 4 + 1] = v; photo.data[id * 4 + 2] = v; photo.data[id * 4 + 3] = 255; });
    writeFileSync(join(dir, 'photo-L.png'), encodePng(photo));
    baseWo.lights[1].labels = [];
    for (let r = 0; r < 3; r++) {
      baseWo.lights[1].labels.push(Array.from(inlineCodes.subarray(r * 3, (r + 1) * 3)).map(codeToToken));
    }
    writeFileSync(join(dir, 'workorder.json'), JSON.stringify(baseWo, null, 2));
    const outDir = join(dir, 'shadow-out');
    const run = runCli(join(dir, 'workorder.json'), outDir, ['--new-light', 'bottom:1.0', '--cell-px', '16']);
    assert.equal(run.status, 0, `CLI 成功应退出 0：${run.stderr}\n${run.stdout}`);
    for (const f of ['solution.json', 'probe.csv', 'height-map.png', 'normals-map.png',
      'proof-draft-1-photo.png', 'proof-draft-2-inline.png',
      'new-draft-1-manual-new.png', 'ambiguity-1-manual-new.png',
      'new-draft-2-cli-bottom-1.png', 'ambiguity-2-cli-bottom-1.png']) {
      assert.ok(existsSync(join(outDir, f)), `CLI 产物存在：${f}`);
    }
    const solution = JSON.parse(readFileSync(join(outDir, 'solution.json'), 'utf8'));
    assert.equal(solution.format, 'qiling-shadow-proof/1');
    // 轮廓采样：(0,2) 为轮廓外。
    assert.equal(solution.cells[0 * 3 + 2].inside, false);
    assert.equal(solution.outline.insideCount, 8);
    // 照片分类计数与写入的亮度像素一致（阈值 影≤90 / 亮≥160）。
    const expectedCounts = {lit: 0, shadow: 0, unknown: 0};
    for (const v of photoVals) {
      if (v <= 90) expectedCounts.shadow++;
      else if (v >= 160) expectedCounts.lit++;
      else expectedCounts.unknown++;
    }
    const photoLight = solution.lights.find(l => l.id === 'photo');
    assert.deepEqual(photoLight.labelCounts, expectedCounts);
    // CLI 追加的新灯也产出了稳定性图。
    const cliNew = solution.newLightReports.find(n => n.lightId === 'cli-bottom-1');
    assert.ok(cliNew && cliNew.ambiguityMap === 'ambiguity-2-cli-bottom-1.png');
    // 所有 PNG 可解码且尺寸合理。
    for (const f of ['height-map.png', 'normals-map.png', 'proof-draft-1-photo.png', 'ambiguity-1-manual-new.png']) {
      const img = decodePng(readFileSync(join(outDir, f)));
      assert.ok(img.width > 0 && img.height > 0, `${f} 可解码`);
    }
    const csv = readFileSync(join(outDir, 'probe.csv'), 'utf8');
    assert.match(csv, /^r,c,inside,measured_mm/);
    console.log('通过 T4b CLI 端到端（轮廓+照片+内联标注+新灯+全部产物）');

    // 冲突 CLI：退出码 2 且只写 conflict.json。
    const dir2 = mkdtempSync(join(tmpdir(), 'shadow-cli-conflict-'));
    const bad = {id: 'cli-conflict', rows: 1, cols: 3, dxMm: 1, dyMm: 1, tiers: [0], edgeMaxDiffMm: 0,
      lights: [{id: 'N', from: 'top', riseMm: 0, labels: [['shadow', 'lit', 'lit']]}]};
    writeFileSync(join(dir2, 'workorder.json'), JSON.stringify(bad));
    const out2 = join(dir2, 'out');
    const run2 = runCli(join(dir2, 'workorder.json'), out2);
    assert.equal(run2.status, 2, `冲突 CLI 应退出 2：${run2.stdout}\n${run2.stderr}`);
    assert.ok(existsSync(join(out2, 'conflict.json')));
    assert.ok(!existsSync(join(out2, 'solution.json')), '停烘：不得写 solution.json');
    assert.ok(!existsSync(join(out2, 'height-map.png')), '停烘：不得写贴图');
    const conflict = JSON.parse(readFileSync(join(out2, 'conflict.json'), 'utf8'));
    assert.equal(conflict.kind, 'observations');
    console.log('通过 T4c CLI 冲突停烘（退出码 2，仅 conflict.json）');
  }

  // ---------------------------------------------------------------
  // T5：物理格距法线。
  // ---------------------------------------------------------------
  {
    // 平面 -> 法线 (0,0,1)。
    const flat = new Float64Array(6).fill(0);
    const n0 = physicalNormals(flat, 2, 3, 2, 2);
    for (let i = 0; i < 6; i++) {
      assert.ok(Math.abs(n0[i * 3]) < 1e-12);
      assert.ok(Math.abs(n0[i * 3 + 1]) < 1e-12);
      assert.ok(Math.abs(n0[i * 3 + 2] - 1) < 1e-12);
    }
    // 斜坡 h[c] = c mm，dx=2：内部 gx = (2-0)/(4)=0.5 -> n=normalize([-0.5,0,1])。
    const ramp = new Float64Array(6);
    for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) ramp[r * 3 + c] = c;
    const n1 = physicalNormals(ramp, 2, 3, 2, 2);
    const expected = [-0.5, 0, 1].map(v => v / Math.hypot(0.5, 1));
    for (let r = 0; r < 2; r++) {
      const id = r * 3 + 1;
      for (let k = 0; k < 3; k++) assert.ok(Math.abs(n1[id * 3 + k] - expected[k]) < 1e-6, `斜坡法线分量 ${k}: ${n1[id * 3 + k]} vs ${expected[k]}`);
      assert.ok(Math.abs(Math.hypot(n1[id * 3], n1[id * 3 + 1], n1[id * 3 + 2]) - 1) < 1e-6);
    }
    // 纵向斜坡 h[r] = r，dy=3：gy 内部 = (2-0)/(6)=1/3，ny 为正（图像 y 向下约定）。
    const rampY = new Float64Array(6);
    for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) rampY[r * 3 + c] = r;
    const n2 = physicalNormals(rampY, 2, 3, 2, 3);
    const idTop = 0 * 3 + 1; // 边界用单侧：gy=(h1-h0)/dy=1/3
    assert.ok(n2[idTop * 3 + 1] > 0);

    // 物理 mm 落影掩码（网格对齐灯）必须与定点严格标签模拟器逐格一致。
    {
      const eqOrder = normalizeOrder({
        id: 'mask-eq', rows: 4, cols: 4, dxMm: 2.5, dyMm: 3,
        tiers: [0, 1, 2, 3], edgeMaxDiffMm: 3,
        lights: [
          {id: 'A', from: 'top-left', riseMm: 0.7},
          {id: 'B', from: 'right', riseMm: 1.1},
        ],
      }, {});
      const modelMm = [
        0, 1, 2, 1,
        1, 2, 3, 2,
        2, 3, 3, 1,
        1, 2, 1, 0,
      ];
      const modelScaled = modelMm.map(v => v * eqOrder.scale);
      const hMm = heightsMm(modelScaled, eqOrder);
      for (const light of eqOrder.lights) {
        const codes = simulateLabelsScaled(modelScaled, eqOrder, light);
        const mask = physicalShadowMask(hMm, eqOrder, light);
        for (let id = 0; id < 16; id++) {
          const simShadow = codes[id] === 2 ? 1 : 0;
          assert.equal(mask[id], simShadow, `物理落影与离散规则不一致 灯${light.id} 格${id}`);
        }
      }
    }
    console.log('通过 T5 物理格距法线与落影等价性');
  }

  console.log('\n硬影反推全部自检通过。');
}

const invoked = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  try {
    shadowCheck();
  } catch (err) {
    console.error('\n自检失败：', err);
    process.exit(1);
  }
}
