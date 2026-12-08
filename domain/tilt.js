// Tangent-space normals for each layer's visible surface. A layer's slope
// uses only its own contiguous exposed neighbours: a one-sided neighbour
// still counts, and a lone exposed top reads flat. Cells that don't show
// the layer read straight up.
import {normal} from './vectors.js';

export const FLAT = [0, 0, 1];

export function slopeOf(layer, flags, surfaces) {
  const width = layer.width, height = layer.height, field = new Float32Array(width * height * 3);
  const own = surfaces[layer.index];
  const shown = (x, y) => x >= 0 && y >= 0 && x < width && y < height && flags[y * width + x];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      field.set(FLAT, i * 3);
      if (!flags[i]) continue;
      const left = shown(x - 1, y), right = shown(x + 1, y);
      const up = shown(x, y - 1), down = shown(x, y + 1);
      let dx = 0, dy = 0;
      if (left && right) dx = (own[i + 1] - own[i - 1]) / 2;
      else if (right) dx = own[i + 1] - own[i];
      else if (left) dx = own[i] - own[i - 1];
      if (up && down) dy = (own[i + width] - own[i - width]) / 2;
      else if (down) dy = own[i + width] - own[i];
      else if (up) dy = own[i] - own[i - width];
      field.set(normal([-dx, dy, 1]), i * 3);
    }
  }
  return field;
}

export function normalsOf(layers, surfaces, shows) {
  return layers.map((layer, index) => slopeOf(layer, shows[index].flags, surfaces));
}
