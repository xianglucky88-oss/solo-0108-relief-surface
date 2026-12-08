// Per-layer readout under the probe: base thickness, exposure area, flush
// tops and owned vertical walls.
export function showLayers(node, layers) {
  node.replaceChildren(...layers.map(layer => {
    const row = document.createElement('div');
    row.className = 'layer';
    row.dataset.kind = layer.flush === layer.flushOk ? 'ok' : 'error';
    row.textContent = `${layer.material}｜底厚 ${layer.base} 毫米｜露顶 ${layer.exposed}｜平齐 ${layer.flushOk}/${layer.flush}｜竖壁 ${layer.walls}`;
    return row;
  }));
}

export function showBadge(node, point) {
  const rows = [
    ['像素', `${point.x}，${point.y}`],
    ['覆盖', point.covered ? '实料' : '空'],
    ['实收高度', `${point.height.toFixed(2)} 毫米`],
    ['受光材料', point.material ?? '无'],
    ['露顶层', point.exposed.join('，') || '无']
  ];
  const list = document.createElement('dl');
  for (const [label, value] of rows) {
    const dt = document.createElement('dt'); dt.textContent = label;
    const dd = document.createElement('dd'); dd.textContent = value;
    list.append(dt, dd);
  }
  node.replaceChildren(list);
}

// Draw the work-order section using the received surface only. Each covered
// cell stands on the shared zero plane, so hidden sheets never appear.
export function drawSection(canvas, data) {
  const samples = data.samples, n = samples.length;
  const highest = samples.reduce((max, sample) => (sample.height == null ? max : Math.max(max, sample.height)), 0) || 1;
  const width = Math.max(64, n * 4), height = 96;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const context = canvas.getContext('2d');
  context.fillStyle = '#242022';
  context.fillRect(0, 0, width, height);
  context.fillStyle = '#ac7652';
  for (let k = 0; k < n; k++) {
    const sample = samples[k];
    if (sample.height == null) continue;
    const x = Math.round(k * width / n), w = Math.max(1, Math.round(width / n));
    const top = Math.round(height - (sample.height / highest) * (height - 8));
    context.fillRect(x, top, w, height - top);
  }
}
