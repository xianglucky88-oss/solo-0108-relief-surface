// 套箍切分面板：在浏览器内复用 domain/hoop.js 的同一套工单求解与验收逻辑，
// 结果画布全部来自 bake() 实收曲面的渲染器；下载走 ui/save。
import {
  defaultWorkOrder, prepareSurface, solveHoop, verifyPlan, jointReadings,
  renderPieceRGBA, renderOverlayRGBA, renderGridLayoutRGBA, renderReportMarkdown,
} from '../domain/hoop.js';
import {paint} from './raster-io.js';
import {save, saveJson} from './save.js';
import {show} from './notice.js';
import {element} from './elements.js';

export function initHoopPanel() {
  const run = document.getElementById('hoop-run');
  const notice = document.getElementById('hoop-notice');
  const verdictNode = document.getElementById('hoop-verdict');
  const tbody = document.querySelector('#hoop-table tbody');
  const buttons = {
    plan: document.getElementById('hoop-save-plan'),
    report: document.getElementById('hoop-save-report'),
    a: document.getElementById('hoop-save-a'),
    b: document.getElementById('hoop-save-b'),
  };
  const canvases = {
    overlay: document.getElementById('hoop-overlay'),
    a: document.getElementById('hoop-a'),
    b: document.getElementById('hoop-b'),
    grid: document.getElementById('hoop-grid'),
  };
  let last = null;

  function renderVerdict(verdict) {
    verdictNode.replaceChildren();
    const title = element('p', verdict.accepted ? '裁决：接收 —— 缺格/重格/错位、弧宽、错格、限高全部通过' : '裁决：拒收', 'hoop-verdict-title');
    title.dataset.kind = verdict.accepted ? 'status' : 'error';
    verdictNode.append(title);
    const list = element('ul', null, 'hoop-checks');
    for (const check of verdict.checks) {
      const li = element('li', `${check.ok ? '✓' : '✗'} ${check.label}：${check.detail}`);
      li.dataset.ok = String(check.ok);
      list.append(li);
    }
    verdictNode.append(list);
  }

  function renderTable(plan) {
    tbody.replaceChildren();
    for (const row of plan.rows) {
      const w1 = row.widths.find(w => w.id === 'P1');
      const w2 = row.widths.find(w => w.id === 'P2');
      const hmax = Math.max(row.joints.J1.hmaxMm, row.joints.J2.hmaxMm);
      const tr = document.createElement('tr');
      for (const value of [
        row.r, row.edges.J1, row.edges.J2,
        w1.arcMm.toFixed(2), `${w2.arcMm.toFixed(2)}${w2.crossesOrigin ? ' ↺' : ''}`,
        row.pairCostMm2.toFixed(2), hmax.toFixed(3),
      ]) {
        const td = document.createElement('td');
        td.textContent = String(value);
        tr.append(td);
      }
      tbody.append(tr);
    }
  }

  run.addEventListener('click', () => {
    try {
      show(notice, '正在烘焙圆周浮雕实收曲面并求解切边…');
      const wo = defaultWorkOrder();
      const surf = prepareSurface(wo);
      const {plan} = solveHoop(wo, surf.result);
      const verdict = verifyPlan(wo, surf.result, plan);
      const readings = jointReadings(wo, surf.result, plan);

      paint(canvases.overlay, renderOverlayRGBA(wo, surf.result, plan));
      paint(canvases.a, renderPieceRGBA(wo, surf.result, plan, 'P1', 'lit'));
      paint(canvases.b, renderPieceRGBA(wo, surf.result, plan, 'P2', 'lit'));
      paint(canvases.grid, renderGridLayoutRGBA(wo, surf.result, plan));
      renderVerdict(verdict);
      renderTable(plan);

      last = {wo, plan, verdict, readings};
      for (const btn of Object.values(buttons)) btn.disabled = false;
      show(notice, verdict.accepted
        ? `方案已接收：最优压边覆盖 ${plan.totalCostMm2} mm²，过零片 ${verdict.zeroCrossing?.piece ?? '—'}。`
        : '方案未通过验收，请查看裁决明细。', !verdict.accepted);
    } catch (error) {
      show(notice, error.message, true);
    }
  });

  buttons.plan.addEventListener('click', () => last && saveJson(last.plan, '套箍切分-plan.json'));
  buttons.report.addEventListener('click', () => last && save(
    new Blob([renderReportMarkdown(last.wo, last.plan, last.verdict, last.readings)], {type: 'text/markdown;charset=utf-8'}),
    '套箍切分-裁决报告.md'));
  buttons.a.addEventListener('click', () => canvases.a.toBlob(blob => blob && save(blob, '套箍甲-P1-斜光.png'), 'image/png'));
  buttons.b.addEventListener('click', () => canvases.b.toBlob(blob => blob && save(blob, '套箍乙-P2-斜光.png'), 'image/png'));
}
