import {pixel} from './pointer.js';

export function eventPoint(event, canvas) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * canvas.width / rect.width,
    y: (event.clientY - rect.top) * canvas.height / rect.height,
  };
}

function isEditableTarget(target) {
  const tag = target?.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable;
}

export function bindBrush({
  canvas,
  toolSelect,
  sizeInput,
  sizeOutput,
  modeSelect,
  undoButton,
  editor,
  onFrame,
  onProbe,
}) {
  let drawing = false;

  const syncTool = () => {
    canvas.dataset.tool = toolSelect.value;
    canvas.setAttribute('aria-label', toolSelect.value === 'brush'
      ? '跨瓦片笔触校样画布，拖拽绘制，点击可在探针工具下读取像素'
      : '斜光校样画布，点击读取像素高度与法线');
    if (sizeOutput) sizeOutput.value = String(sizeInput.value);
    if (sizeOutput && sizeOutput.textContent !== sizeInput.value) {
      sizeOutput.textContent = sizeInput.value;
    }
  };

  const frame = () => {
    editor.flushDirty((tile, changes) => {
      onFrame?.(tile, changes);
    });
    undoButton.disabled = editor.undoCount === 0;
  };

  canvas.addEventListener('pointerdown', event => {
    if (toolSelect.value !== 'brush' || event.button !== 0) return;
    event.preventDefault();
    drawing = true;
    try { canvas.setPointerCapture(event.pointerId); } catch { /* synthetic or already released */ }
    const point = eventPoint(event, canvas);
    editor.startStroke({radius: Number(sizeInput.value), mode: modeSelect.value});
    editor.extendStroke(point.x, point.y);
    frame();
  });

  canvas.addEventListener('pointermove', event => {
    if (!drawing || toolSelect.value !== 'brush') return;
    event.preventDefault();
    const point = eventPoint(event, canvas);
    editor.extendStroke(point.x, point.y);
    frame();
  });

  const finish = event => {
    if (!drawing) return;
    drawing = false;
    try {
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    } catch { /* ignore */ }
    // Include the release position in case the browser omitted a final move.
    const point = eventPoint(event, canvas);
    editor.extendStroke(point.x, point.y);
    frame();
    editor.finishStroke();
    undoButton.disabled = editor.undoCount === 0;
  };
  canvas.addEventListener('pointerup', finish);
  canvas.addEventListener('pointercancel', finish);

  canvas.addEventListener('click', event => {
    if (toolSelect.value !== 'probe') return;
    const [x, y] = pixel(event, canvas);
    onProbe?.(x, y);
  });

  toolSelect.addEventListener('change', syncTool);
  sizeInput.addEventListener('input', syncTool);
  syncTool();

  return {
    syncTool,
    refreshUndoButton() { undoButton.disabled = editor.undoCount === 0; },
  };
}

export function bindUndo(button, editor, onTile, onComplete) {
  const undo = () => {
    const entry = editor.undo();
    if (!entry) return false;
    const updates = editor.flushDirty((tile, changes) => onTile?.(tile, changes));
    button.disabled = editor.undoCount === 0;
    onComplete?.(updates);
    return true;
  };

  button.addEventListener('click', () => undo());
  window.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !event.shiftKey) {
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
      undo();
    }
  });
  return undo;
}
