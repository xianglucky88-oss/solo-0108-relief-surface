// 演示用机走记录案例：一个“合法但与计划不同”的实际件，以及若干必须被收件端拒收的记录。
// 期望值供 check.js 断言；CLI 把复核结果写入 out/rejects。
import { heuristicSolve, structuralRoutes } from './solve.js';
import { planToLog } from './receiver.js';
import { cellXY } from './schema.js';

const xy = (C, idx) => cellXY(idx, C.W); // -> [x,y]
const entryXY = (C, l) => cellXY(C.entry[l], C.W);

// 合法但不同的实际件：把同一工单预算收紧到 12 步跑启发式，得到另一条合法行程
export function buildAltLog(C, graphs) {
  const Calt = { ...C, budget: Math.min(12, C.budget) };
  const alt = heuristicSolve(Calt, graphs, { beam: 2000 });
  const log = planToLog(alt, C);
  log.note = '另一条合法机走记录（按 12 步内部约束生成，仍满足工单总预算），用于演示合法件与计划不同时的真实残料/去料差额。';
  return { log, result: alt };
}

export function buildRejectCases(C, graphs) {
  const e0 = entryXY(C, 0); // Z7 入口 [3,1]
  const e1 = entryXY(C, 1); // Z6 入口 [2,2]
  const e5 = entryXY(C, 5); // Z2 入口 [1,5]
  const cases = [];
  const mk = (name, log, expect) => ({ name, log, expect });

  // 1) 足迹压夹具（左上颚），最先违规在 [1,1]
  cases.push(mk('clamp-collision', {
    format: 'relief-machine-log/1', workorderId: C.id,
    trips: [{ tripNo: 1, layer: 'Z7', steps: 2, retracted: true,
      path: [e0, [2, 1], [1, 1]] }],
  }, { code: 'CLAMP_COLLISION', trip: 1, position: [1, 1] }));

  // 2) 足迹出界（从顶层入口向上一步到 y=0，十字刀臂伸出板外）
  cases.push(mk('out-of-bounds', {
    format: 'relief-machine-log/1', workorderId: C.id,
    trips: [{ tripNo: 1, layer: 'Z7', steps: 1, retracted: true,
      path: [e0, [3, 0]] }],
  }, { code: 'OUT_OF_BOUNDS', trip: 1, position: [3, 0] }));

  // 3) 落刀位不是该层入口（误用 Z6 入口落 Z7 层）
  cases.push(mk('entry-mismatch', {
    format: 'relief-machine-log/1', workorderId: C.id,
    trips: [{ tripNo: 1, layer: 'Z7', steps: 0, retracted: true, path: [e1] }],
  }, { code: 'ENTRY_MISMATCH', trip: 1, position: e1 }));

  // 4) 先切最深层 Z2，第二趟回升到 Z7
  cases.push(mk('layer-rise', {
    format: 'relief-machine-log/1', workorderId: C.id,
    trips: [
      { tripNo: 1, layer: 'Z2', steps: 0, retracted: true, path: [e5] },
      { tripNo: 2, layer: 'Z7', steps: 0, retracted: true, path: [e0] },
    ],
  }, { code: 'LAYER_RISE', trip: 2, position: e0 }));

  // 5) 不共边移动（[3,1] 直接跳到 [5,1]，且 [5,1] 是挡轨夹具）
  cases.push(mk('not-edge-adjacent', {
    format: 'relief-machine-log/1', workorderId: C.id,
    trips: [{ tripNo: 1, layer: 'Z7', steps: 1, retracted: true,
      path: [e0, [5, 1]] }],
  }, { code: 'NOT_EDGE_ADJACENT', trip: 1, position: [5, 1] }));

  // 6) 超预算：Z7 入口分量的 DFS 闭合巡游（26 边 > 18），第 19 步超限
  const dfs = structuralRoutes(C, graphs[0], 0).find(r => r.tag === 'dfs-tour');
  const overPath = dfs.path.map(p => xy(C, p));
  cases.push(mk('budget-exceeded', {
    format: 'relief-machine-log/1', workorderId: C.id,
    trips: [{ tripNo: 1, layer: 'Z7', steps: overPath.length - 1, retracted: true, path: overPath }],
  }, { code: 'BUDGET_EXCEEDED', trip: 1, position: overPath[19], usedSteps: 19 }));

  // 7) 末尾未撤刀且未回口：末刀位 [2,2]
  cases.push(mk('end-not-retracted', {
    format: 'relief-machine-log/1', workorderId: C.id,
    trips: [{ tripNo: 1, layer: 'Z7', steps: 2, retracted: false,
      path: [e0, [3, 2], [2, 2]] }],
  }, { code: 'END_NOT_RETRACTED', trip: 1, position: [2, 2] }));

  return cases;
}
