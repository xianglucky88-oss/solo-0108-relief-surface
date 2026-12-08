// Vertical walls between exposed layers. A shared edge is a true wall when
// both cells sit on the received surface and their heights genuinely differ,
// yet no layer is exposed on both. Ordinary relief is one layer's own
// continuous slope, so relief neighbours share that layer's exposure and are
// never walls. Where two layers meet but neither shows on both cells and the
// received tops differ, the edge is a true step even if the gap is small; a
// small gap makes it awkward contact, not a slope.
//
// The wall faces the lower cell: its tangent-space normal leans wholly along
// that facing with no upward component, so the riser reads vertical.
//
// The wall belongs entirely to the higher side's exposed layer; where several
// layers are exposed on that cell, the work order's recording priority picks
// the owner. Cells on the same visible top are one continuous plane and never
// become a wall.
import {normal} from './vectors.js';

const shownAt = (shows, i) => shows.some(info => info.flags[i]);
const sharedAt = (shows, a, b) => shows.some(info => info.flags[a] && info.flags[b]);
const lean = (dx, dy) => normal([dx, dy, 0]);

export function wallsOf(order, layers, top, shows, sameHeight) {
  const width = layers[0].width, height = layers[0].height, walls = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (top[i] === -Infinity || !shownAt(shows, i)) continue;
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const j = ny * width + nx;
        if (top[j] === -Infinity) continue;
        if (Math.abs(top[i] - top[j]) <= sameHeight) continue;
        if (sharedAt(shows, i, j)) continue;
        const high = top[i] >= top[j] ? i : j, low = high === i ? j : i;
        if (!shownAt(shows, high)) continue;
        // The face stands between the two cells and looks toward the lower
        // one, so its outward lean points from the high cell to the low cell.
        const facing = high === i ? [nx - x, ny - y] : [x - nx, y - ny];
        const owners = layers
          .filter(layer => shows[layer.index].flags[high])
          .sort((a, b) => a.priority - b.priority)
          .map(layer => layer.index);
        walls.push({ high, low, facing, owners, gap: Math.abs(top[high] - top[low]) });
      }
    }
  }
  return walls;
}

// Stamp each wall's facing on the higher cell of every exposed layer that
// owns it. A corner that meets two walls combines both leanings so it stays
// vertical on both faces.
export function applyWalls(normals, walls) {
  const grouped = new Map();
  for (const wall of walls) {
    for (const k of wall.owners) {
      const key = `${k}:${wall.high}`;
      const entry = grouped.get(key) ?? { k, cell: wall.high, dx: 0, dy: 0 };
      entry.dx += wall.facing[0];
      entry.dy += wall.facing[1];
      grouped.set(key, entry);
    }
  }
  for (const { k, cell, dx, dy } of grouped.values()) {
    if (dx === 0 && dy === 0) continue;
    normals[k].set(lean(dx, dy), cell * 3);
  }
  return normals;
}
