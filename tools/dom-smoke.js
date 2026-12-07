// Minimal DOM wiring smoke test for the browser entry point.  It is not a
// replacement for a real browser, but exercises module wiring and pointer/undo
// handlers without a DOM dependency.
const ctx = { putImageData() {} };

function makeElement(id, value = '') {
  const listeners = new Map();
  const element = {
    id, value, textContent: id === 'brush-size-value' ? '18' : '',
    disabled: false, dataset: {}, style: {}, files: [], width: 300, height: 150,
    children: [], listeners,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    setAttribute() {}, removeAttribute() {}, removeEventListener() {},
    setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture() { return true; },
    getContext() { return ctx; },
    getBoundingClientRect() { return {left: 0, top: 0, width: this.width, height: this.height}; },
    replaceChildren(...nodes) { this.children = nodes; },
    append(...nodes) { this.children.push(...nodes); },
  };
  Object.defineProperty(element, 'valueAsNumber', {get() { return Number(this.value); }});
  return element;
}

const ids = ['profile','notice','light','depth','normal','probe','azimuth','elevation','undo','tool','brush-size','brush-size-value','brush-mode','open','sample','save-height','save-normal','save-report'];
const elements = new Map(ids.map(id => [id, makeElement(id)]));
elements.get('azimuth').value = '135';
elements.get('elevation').value = '35';
elements.get('tool').value = 'brush';
elements.get('brush-size').value = '18';
elements.get('brush-mode').value = 'cover';
elements.get('profile').elements = {
  threshold: makeElement('threshold', '128'),
  width: makeElement('width', '10'),
  depth: makeElement('depth', '7'),
  shape: {value: 'soft'},
};

globalThis.document = {
  getElementById: id => elements.get(id),
  createElement: tag => ({tagName: tag.toUpperCase(), textContent: '', className: '', children: [], append(...nodes) { this.children.push(...nodes); }}),
};
globalThis.window = {addEventListener() {}};
globalThis.ImageData = class ImageDataStub {
  constructor(data, width, height) { this.data = data; this.width = width; this.height = height; }
};

await import('../main.js');

function emit(id, type, event = {}) {
  for (const fn of elements.get(id).listeners.get(type) ?? []) fn(event);
}
const pointer = (x, y, extra = {}) => ({button: 0, pointerId: 1, clientX: x, clientY: y, preventDefault() {}, ...extra});

emit('light', 'pointerdown', pointer(100, 100));
emit('light', 'pointermove', pointer(108, 108));
emit('light', 'pointermove', pointer(116, 112));
emit('light', 'pointerup', pointer(116, 112));
if (elements.get('undo').disabled) throw new Error('brush stroke did not enable undo');

emit('undo', 'click', {});
if (!elements.get('undo').disabled) throw new Error('undo did not clear the history button');
if (!elements.get('notice').textContent.includes('撤销')) throw new Error('undo notice was not shown');

elements.get('tool').value = 'probe';
emit('tool', 'change', {});
emit('light', 'click', {clientX: 100, clientY: 100});
const probeList = elements.get('probe').children[0];
if (!probeList || probeList.children.length !== 10) throw new Error('probe did not render five rows');

elements.get('profile').elements.width.value = '4';
elements.get('profile').elements.depth.value = '3';
await elements.get('profile').onsubmit({preventDefault() {}});
if (elements.get('notice').dataset.kind === 'error') {
  throw new Error(`parameter submit failed: ${elements.get('notice').textContent}`);
}

console.log('DOM 接线冒烟通过');
