import {defaultWorkOrder, prepareSurface, buildAnalysis, solveHoop, verifyPlan} from '../domain/hoop.js';

const wo = defaultWorkOrder();
const t0 = Date.now();
const surf = prepareSurface(wo);
console.log('bake', surf.result.width, 'x', surf.result.height, 'in', Date.now() - t0, 'ms');
const analysis = buildAnalysis(wo, surf.result);
const {validated} = analysis;
const N = validated.grid.columns;

// 候选可行性矩阵
for (const row of analysis.candidates) {
  const parts = [];
  for (const j of wo.joints) {
    const list = row.joints[j.id];
    const all = [];
    for (let e = j.zone.start; e <= j.zone.end; e++) {
      const c = list.find(x => x.edge === e);
      if (!c) all.push(`${e}:禁`);
      else all.push(`${e}:${c.capOk ? 'ok' : 'CAP' + c.hmaxMm.toFixed(1)} c=${c.costMm2.toFixed(0)}`);
    }
    parts.push(`${j.id}[${all.join(' ')}]`);
  }
  console.log(`r${String(row.r).padStart(2)}`, parts.join(' | '));
}

const t1 = Date.now();
const {plan} = solveHoop(wo, surf.result);
console.log('solve', Date.now() - t1, 'ms; totalCost', plan.totalCostMm2, 'optDP', plan.optimizer.optimalCostMm2, 'states', plan.optimizer.dpStateVisits, 'trans', plan.optimizer.transitions);
console.log('repeatEvents', plan.repeatEvents.length);
for (const e of plan.repeatEvents.slice(0, 10)) console.log('  REP', JSON.stringify(e));
console.log('chosen edges per row:');
for (const row of plan.rows) {
  const w1 = row.widths.find(w => w.id === 'P1'), w2 = row.widths.find(w => w.id === 'P2');
  console.log(`r${String(row.r).padStart(2)} a=${row.edges.J1} b=${row.edges.J2} n1=${w1.cells}(${w1.arcMm.toFixed(1)}mm${w1.crossesOrigin ? '*0' : ''}) n2=${w2.cells}(${w2.arcMm.toFixed(1)}${w2.crossesOrigin ? '*0' : ''}) cost=${row.pairCostMm2.toFixed(1)} hmax J1=${row.joints.J1.hmaxMm} J2=${row.joints.J2.hmaxMm}`);
}
const verdict = verifyPlan(wo, surf.result, plan, analysis);
console.log('ACCEPTED', verdict.accepted);
for (const c of verdict.checks) console.log(' ', c.ok ? 'PASS' : 'FAIL', c.id, '-', c.detail.slice(0, 220));
if (verdict.errors.length) console.log('ERRORS', verdict.errors);
