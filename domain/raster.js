export function rgba(width, height) { return { width, height, data: new Uint8ClampedArray(width * height * 4) }; }
export function gray(output, i, value) { output.data.set([value, value, value, 255], i * 4); }
export function copy(image) { return { width: image.width, height: image.height, data: new Uint8ClampedArray(image.data) }; }
