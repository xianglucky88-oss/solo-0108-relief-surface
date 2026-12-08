// 收件端（独立复核）：只凭实际机走记录 + 同一工单，复核步骤、撤刀、预算、残料。
// 发现违规即拒收，并给出最先违规的趟号与刀位；记录末尾未撤刀时报最后刀位。
import { placement, cellXY } from './schema.js';
import { volumeOf } from './geom.js';

export function resolveLayer(C, ref) {
  if (typeof ref === 'number' && Number.isInteger(ref)) {
    // 允许 0 基索引或 1 基趟内层号：数字按 0 基索引；若越界再试 1 基
    if (ref >= 0 && ref < C.layers.length) return ref;
    if (ref >= 1 && ref <= C.layers.length) return ref - 1;
    return null;
  }
  if (typeof ref === 'string') {
    const i = C.layers.findIndex(l => l.id === ref);
    if (i >= 0) return i;
    const n = Number(ref);
    if (Number.isInteger(n) && n >= 1 && n <= C.layers.length) return n - 1;
  }
  return null;
}

function posOf(p) {
  return Array.isArray(p) && p.length >= 2 ? [p[0], p[1]] : null;
}

// 复核一条机走记录。返回 receipt；accepted=false 时带 firstViolation。
export function verifyLog(C, log) {
  if (!log || typeof log !== 'object') return { accepted: false, firstViolation: { code: 'BAD_LOG', trip: 0, position: null, message: '机走记录不是对象' } };
  const trips = log.trips ?? log.passes ?? log.runs;
  if (!Array.isArray(trips)) return { accepted: false, firstViolation: { code: 'BAD_LOG', trip: 0, position: null, message: '记录缺少 trips 数组' } };

  const h = Float64Array.from(C.blank); // 实际残料回放
  let totalSteps = 0;
  let lastLayerIdx = -1;
  const tripReceipts = [];
  let lastPosition = null;

  const reject = (v) => ({ accepted: false, firstViolation: v, replay: { totalSteps, trips: tripReceipts, lastPosition } });

  for (let i = 0; i < trips.length; i++) {
    const trip = trips[i] || {};
    const tripNo = trip.tripNo ?? i + 1;
    const isLast = i === trips.length - 1;
    const path = trip.path ?? trip.centers ?? trip.route;
    const layerIdx = resolveLayer(C, trip.layer ?? trip.layerId ?? trip.level);

    if (layerIdx === null) {
      return reject({ code: 'UNKNOWN_LAYER', trip: tripNo, position: posOf(Array.isArray(path) ? path[0] : null), message: `第 ${tripNo} 趟引用了工单中不存在的切层 ${JSON.stringify(trip.layer)}` });
    }
    if (layerIdx < lastLayerIdx) {
      return reject({ code: 'LAYER_RISE', trip: tripNo, position: posOf(Array.isArray(path) ? path[0] : null),
        message: `第 ${tripNo} 趟回到了更高切层 ${C.layers[layerIdx].id}(z=${C.layers[layerIdx].z})，违反“不允许回升切层”` });
    }
    if (!Array.isArray(path) || path.length === 0) {
      return reject({ code: 'EMPTY_PATH', trip: tripNo, position: null, message: `第 ${tripNo} 趟没有刀心路径` });
    }
    for (const p of path) {
      if (!Array.isArray(p) || p.length < 2 || !Number.isInteger(p[0]) || !Number.isInteger(p[1])) {
        return reject({ code: 'BAD_POSITION', trip: tripNo, position: posOf(p), message: `第 ${tripNo} 趟存在非法刀位 ${JSON.stringify(p)}` });
      }
    }
    const declaredSteps = trip.steps ?? trip.feedSteps;
    const pathSteps = path.length - 1;
    if (declaredSteps !== undefined && Number.isInteger(declaredSteps) && declaredSteps !== pathSteps) {
      return reject({ code: 'DECLARED_STEPS_MISMATCH', trip: tripNo, position: posOf(path[path.length - 1]),
        message: `第 ${tripNo} 趟申报步数 ${declaredSteps} 与记录路径边数 ${pathSteps} 不一致` });
    }

    const entryIdx = C.entry[layerIdx];
    const firstIdx = path[0][1] * C.W + path[0][0];
    if (firstIdx !== entryIdx) {
      const [ex, ey] = cellXY(entryIdx, C.W);
      return reject({ code: 'ENTRY_MISMATCH', trip: tripNo, position: posOf(path[0]), expected: [ex, ey],
        message: `第 ${tripNo} 趟落刀位 ${JSON.stringify(path[0])} 不是第 ${layerIdx + 1} 层入口 [${ex},${ey}]` });
    }

    for (let k = 0; k < path.length; k++) {
      const [x, y] = path[k];
      const p = y * C.W + x;
      lastPosition = [x, y];
      if (k > 0) {
        const [px, py] = path[k - 1];
        if (Math.abs(x - px) + Math.abs(y - py) !== 1) {
          return reject({ code: 'NOT_EDGE_ADJACENT', trip: tripNo, position: [x, y],
            message: `第 ${tripNo} 趟第 ${k + 1} 个刀位 [${x},${y}] 与上一刀位 [${px},${py}] 不共边` });
        }
        totalSteps += 1;
        if (totalSteps > C.budget) {
          return reject({ code: 'BUDGET_EXCEEDED', trip: tripNo, position: [x, y], usedSteps: totalSteps, budget: C.budget,
            message: `第 ${tripNo} 趟到达 [${x},${y}] 时累计进给+回程 ${totalSteps} 步，超过总预算 ${C.budget}` });
        }
      }
      const r = placement(C, p, layerIdx);
      if (!r.ok) {
        const codeMap = { '足迹出界': 'OUT_OF_BOUNDS', '足迹压夹具': 'CLAMP_COLLISION', '伤及比本层更高的目标料': 'DAMAGE_HIGHER_TARGET' };
        return reject({ code: codeMap[r.reason] ?? 'PLACEMENT_ILLEGAL', trip: tripNo, position: [x, y], detail: r,
          message: `第 ${tripNo} 趟刀位 [${x},${y}]（第 ${layerIdx + 1} 层 z=${C.layers[layerIdx].z}）${r.reason}` });
      }
      // 回放真实切削
      const z = C.layers[layerIdx].z;
      for (const c of r.cells) if (z < h[c]) h[c] = z;
    }

    const last = path[path.length - 1];
    const lastIdx = last[1] * C.W + last[0];
    const returned = lastIdx === entryIdx;
    const retracted = trip.retracted === true || trip.retract === true || trip.retractDone === true;

    if (!returned || !retracted) {
      const v = {
        code: isLast ? 'END_NOT_RETRACTED' : 'TRIP_NOT_CLOSED',
        trip: tripNo, position: [last[0], last[1]], returnedToEntry: returned, retracted,
        message: isLast
          ? `记录末尾第 ${tripNo} 趟未在入口撤刀（回到入口=${returned}，撤刀标记=${retracted}）；末刀位 [${last[0]},${last[1]}]`
          : `第 ${tripNo} 趟未回到该层入口撤刀（回到入口=${returned}，撤刀标记=${retracted}），末刀位 [${last[0]},${last[1]}]`,
      };
      return reject(v);
    }

    tripReceipts.push({ trip: tripNo, layer: layerIdx, layerId: C.layers[layerIdx].id, steps: pathSteps, pathLength: path.length });
    lastLayerIdx = layerIdx;
  }

  const volumeRemoved = volumeOf(C, h);
  return {
    accepted: true,
    workorderId: C.id,
    totalSteps,
    budget: C.budget,
    stepsWithinBudget: totalSteps <= C.budget,
    volumeRemoved,
    residual: Array.from(h),
    trips: tripReceipts,
    lastPosition,
    recordTrips: trips.length,
  };
}

// 把优化计划转成收件端机走记录
export function planToLog(plan, C) {
  return {
    format: 'relief-machine-log/1',
    workorderId: C.id,
    budget: C.budget,
    note: '由同一工单的最优合法计划导出；path 为刀心共边格序列，首点为该层入口，末点回到入口，retracted=true。',
    trips: plan.trips.map((t, i) => ({
      tripNo: i + 1,
      layer: C.layers[t.layer].id,
      layerIndex: t.layer,
      z: C.layers[t.layer].z,
      steps: t.path.length - 1,
      retracted: true,
      path: t.path.map(p => { const [x, y] = cellXY(p, C.W); return [x, y]; }),
    })),
  };
}

// 合法但与计划不同的实际件：复核实际记录并对比计划残料/去料差额
export function evaluateActual(C, actualLog, planResult) {
  const receipt = verifyLog(C, actualLog);
  if (!receipt.accepted) return { kind: 'rejected', rejection: receipt.firstViolation, replay: receipt.replay };
  const planH = planResult.residual;
  const residualDelta = receipt.residual.map((h, c) => h - planH[c]); // >0 实际残料更高（去得更少）
  let residualVolumeDelta = 0;
  for (let c = 0; c < C.W * C.H; c++) residualVolumeDelta += C.cellArea * residualDelta[c];
  return {
    kind: 'legal-different-piece',
    actual: { totalSteps: receipt.totalSteps, volumeRemoved: receipt.volumeRemoved, residual: receipt.residual, trips: receipt.trips },
    plan: { totalSteps: planResult.totalSteps, volumeRemoved: planResult.volumeRemoved, residual: planH },
    delta: {
      volumeRemovedActualMinusPlan: receipt.volumeRemoved - planResult.volumeRemoved,
      stepsActualMinusPlan: receipt.totalSteps - planResult.totalSteps,
      residualHeightDelta: residualDelta,
      residualVolumeDelta, // 与体积差互为相反数口径（按残料高度差×面积求和）
    },
  };
}
