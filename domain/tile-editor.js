import {bakeFields} from './project.js';
import {preferences} from './settings.js';
import {reportDocument} from './report.js';

const HASH_OFFSET = 0x811c9dc5;
const HASH_PRIME = 0x01000193;

function hashBytes(bytes, seed = HASH_OFFSET) {
  let hash = seed >>> 0;
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i];
    hash = Math.imul(hash, HASH_PRIME);
  }
  return hash >>> 0;
}

function hashTypedArray(values) {
  return hashBytes(new Uint8Array(values.buffer, values.byteOffset, values.byteLength));
}

export function mapSignature(map) {
  return hashBytes(map).toString(16).padStart(8, '0');
}

export function tileSignature(tile) {
  return [
    hashTypedArray(tile.mask),
    hashTypedArray(tile.distance),
    hashTypedArray(tile.distanceSign),
    hashTypedArray(tile.heights),
    hashTypedArray(tile.normals),
    hashTypedArray(tile.heightMap),
    hashTypedArray(tile.normalMap),
  ].map(value => value.toString(16).padStart(8, '0')).join('.');
}

function tileByteSize(tile) {
  return tile.mask.byteLength + tile.distance.byteLength + tile.distanceSign.byteLength
    + tile.heights.byteLength + tile.normals.byteLength + tile.heightMap.byteLength
    + tile.normalMap.byteLength;
}

function pointCoordinates(point) {
  if (Array.isArray(point)) return {x: Number(point[0]), y: Number(point[1])};
  return {x: Number(point?.x), y: Number(point?.y)};
}

function brushTarget(mode, value) {
  if (mode === 'erase' || mode === 'clear' || mode === 'remove' || mode === 0) return 0;
  if (Number.isFinite(value)) return Math.max(0, Math.min(255, Math.round(value)));
  return 255;
}

/**
 * Chunked manuscript.  The full draft is only represented as independent alpha
 * blocks; a stroke snapshots and restores only the blocks it actually touches.
 */
export class BlockSource {
  constructor(width, height, source, blockSize = 32) {
    this.width = width;
    this.height = height;
    this.blockSize = Math.max(1, Math.floor(blockSize) || 1);
    this.blockColumns = Math.ceil(width / this.blockSize);
    this.blockRows = Math.ceil(height / this.blockSize);
    this.blocks = new Map();

    let coverage;
    if (source instanceof Uint8Array && source.length === width * height) {
      coverage = source;
    } else if (source?.alpha instanceof Uint8Array && source.alpha.length === width * height) {
      coverage = source.alpha;
    } else if (source?.data) {
      if (source.data.length === width * height * 4) {
        coverage = new Uint8Array(width * height);
        for (let i = 0; i < width * height; i += 1) coverage[i] = source.data[i * 4 + 3];
      } else if (source.data.length === width * height) {
        coverage = source.data;
      } else {
        throw new Error('原稿像素数据尺寸不正确。');
      }
    } else {
      throw new Error('需要提供原稿图像或 alpha 场。');
    }

    for (let by = 0; by < this.blockRows; by += 1) {
      for (let bx = 0; bx < this.blockColumns; bx += 1) {
        const x0 = bx * this.blockSize;
        const y0 = by * this.blockSize;
        const w = Math.min(this.blockSize, width - x0);
        const h = Math.min(this.blockSize, height - y0);
        const data = new Uint8Array(w * h);
        for (let y = 0; y < h; y += 1) {
          for (let x = 0; x < w; x += 1) {
            data[y * w + x] = coverage[(y0 + y) * width + (x0 + x)];
          }
        }
        const key = BlockSource.key(bx, by);
        this.blocks.set(key, {key, bx, by, x0, y0, w, h, data});
      }
    }
  }

  static key(bx, by) { return `${bx}:${by}`; }

  get bytes() {
    let total = 0;
    for (const block of this.blocks.values()) total += block.data.byteLength;
    return total;
  }

  blockAt(x, y) {
    const bx = Math.max(0, Math.min(this.blockColumns - 1, Math.floor(x / this.blockSize)));
    const by = Math.max(0, Math.min(this.blockRows - 1, Math.floor(y / this.blockSize)));
    return this.blocks.get(BlockSource.key(bx, by));
  }

  getAlpha(x, y) {
    const block = this.blockAt(x, y);
    return block.data[(y - block.y0) * block.w + (x - block.x0)];
  }

  setAlpha(x, y, value) {
    const block = this.blockAt(x, y);
    block.data[(y - block.y0) * block.w + (x - block.x0)] = value;
  }

  copyBlock(key) {
    return this.blocks.get(key).data.slice();
  }

  restoreBlock(key, snapshot) {
    this.blocks.get(key).data.set(snapshot);
  }

  readRect(x0, y0, width, height) {
    const result = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        result[y * width + x] = this.getAlpha(x0 + x, y0 + y);
      }
    }
    return result;
  }
}

/** Bounded LRU residence set for derived tiles. */
export class TileCache {
  constructor(maxBytes = Number.POSITIVE_INFINITY, maxTiles = Number.POSITIVE_INFINITY) {
    this.maxBytes = Math.max(0, Number(maxBytes) || 0);
    this.maxTiles = Math.max(1, Math.floor(Number(maxTiles) || Number.POSITIVE_INFINITY));
    this.entries = new Map();
    this.bytes = 0;
  }

  get size() { return this.entries.size; }

  get(key) {
    const tile = this.entries.get(key);
    if (!tile) return undefined;
    this.entries.delete(key);
    this.entries.set(key, tile);
    return tile;
  }

  set(key, tile) {
    if (this.entries.has(key)) {
      this.bytes -= tileByteSize(this.entries.get(key));
      this.entries.delete(key);
    }
    tile.bytes = tileByteSize(tile);
    this.entries.set(key, tile);
    this.bytes += tile.bytes;
    this.evict();
  }

  delete(key) {
    const tile = this.entries.get(key);
    if (!tile) return false;
    this.bytes -= tile.bytes || tileByteSize(tile);
    this.entries.delete(key);
    return true;
  }

  clear() {
    this.entries.clear();
    this.bytes = 0;
  }

  evict() {
    while (this.entries.size > this.maxTiles || this.bytes > this.maxBytes) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey);
      this.bytes -= oldest.bytes || tileByteSize(oldest);
      this.entries.delete(oldestKey);
      if (this.entries.size === 0) break;
    }
  }
}

function storeDistance(raw, range, distance, sign, index) {
  if (Number.isFinite(raw) && Math.abs(raw) <= range + 1e-9) {
    distance[index] = raw;
    sign[index] = raw > 0 ? 1 : raw < 0 ? -1 : 0;
  } else {
    // Out-of-range geometry is saturated by profile/normal generation.  Keep
    // only the sign; callers can present the range boundary instead of a full
    // float distance field.
    distance[index] = Number.NaN;
    if (Number.isFinite(raw)) sign[index] = raw > 0 ? 1 : -1;
    else sign[index] = raw > 0 ? 1 : raw < 0 ? -1 : 0;
  }
}

/**
 * Tile-oriented relief document.
 *
 * The first bake may be a complete image bake.  Later brush work writes chunked
 * source blocks and recomputes only dependency-closed tiles.  Derived tiles are
 * held in a bounded LRU work-order cache; undo stores only touched source
 * blocks and never materializes a full image.
 */
export class TileEditor {
  constructor(source, settings, options = {}) {
    if (!source || !Number.isInteger(source.width) || !Number.isInteger(source.height)) {
      throw new Error('瓦片文档需要有效的原稿尺寸。');
    }
    this.width = source.width;
    this.height = source.height;
    this.config = preferences(settings);
    this.tileSize = Math.max(1, Math.floor(Number(options.tileSize) || 32));
    this.sourceBlockSize = Math.max(1, Math.floor(Number(options.sourceBlockSize) || this.tileSize));
    this.maxUndo = Math.max(0, Math.floor(Number(options.maxUndo) || 32));
    this.source = new BlockSource(this.width, this.height, source, this.sourceBlockSize);

    const workOrder = options.workOrder && typeof options.workOrder === 'object' ? options.workOrder : {};
    const requestedBudget = options.budgetBytes ?? options.maxResidentBytes ?? workOrder.maxBytes
      ?? workOrder.limitBytes ?? Number.POSITIVE_INFINITY;
    const requestedTiles = options.maxTiles ?? workOrder.maxTiles ?? workOrder.limitTiles
      ?? Number.POSITIVE_INFINITY;
    // The manuscript blocks are staging.  The work-order byte cap bounds the
    // resident derived-tile working set after accounting for those blocks.
    const cacheBudget = Number.isFinite(requestedBudget)
      ? Math.max(0, requestedBudget - this.source.bytes)
      : Number.POSITIVE_INFINITY;
    this.workOrder = {
      maxBytes: requestedBudget,
      maxTiles: requestedTiles,
      tileSize: this.tileSize,
      sourceBytes: this.source.bytes,
      derivedCacheBytes: cacheBudget,
    };
    this.cache = new TileCache(cacheBudget, requestedTiles);
    this.publishedMaps = new Map();
    this.history = [];
    this.activeStroke = null;
    this.dirtyKeys = new Set();
    this.revision = 0;
    this.nextStrokeId = 1;
  }

  get tileColumns() { return Math.ceil(this.width / this.tileSize); }
  get tileRows() { return Math.ceil(this.height / this.tileSize); }
  get undoCount() { return this.history.length; }
  get canUndo() { return this.history.length > 0; }

  static key(tx, ty) { return `${tx}:${ty}`; }
  key(tx, ty) { return TileEditor.key(tx, ty); }

  tileBounds(tx, ty) {
    const x0 = tx * this.tileSize;
    const y0 = ty * this.tileSize;
    return {
      x0, y0,
      x1: Math.min(this.width, x0 + this.tileSize),
      y1: Math.min(this.height, y0 + this.tileSize),
    };
  }

  tileCoordinatesAt(x, y) {
    return {
      tx: Math.max(0, Math.min(this.tileColumns - 1, Math.floor(x / this.tileSize))),
      ty: Math.max(0, Math.min(this.tileRows - 1, Math.floor(y / this.tileSize))),
    };
  }

  tileAt(x, y) {
    const {tx, ty} = this.tileCoordinatesAt(x, y);
    return this.ensureTile(this.key(tx, ty));
  }

  *allKeys() {
    for (let ty = 0; ty < this.tileRows; ty += 1) {
      for (let tx = 0; tx < this.tileColumns; tx += 1) yield this.key(tx, ty);
    }
  }

  eachTile(callback) {
    for (const key of this.allKeys()) {
      const tile = this.ensureTile(key);
      const changes = this.publishMaps(tile);
      callback(tile, changes);
    }
  }

  dependencyMargin(config = this.config) {
    // A signed value inside the slope range has its nearest opposite cell
    // center at <= width + 1/2.  The extra cells cover the one-pixel normal
    // halo and the crop's own padding convention.
    return Math.max(2, Math.ceil(config.width + 0.5) + 2);
  }

  markRect(rect) {
    if (!rect) return;
    const margin = this.dependencyMargin();
    // Tile T's computation patch is its own rectangle expanded by margin.
    // Select exactly the tile indices whose patch can intersect this pixel rect.
    const tx0 = Math.max(0, Math.floor((rect.x0 - margin) / this.tileSize));
    const tx1 = Math.min(this.tileColumns - 1, Math.floor((rect.x1 + margin) / this.tileSize));
    const ty0 = Math.max(0, Math.floor((rect.y0 - margin) / this.tileSize));
    const ty1 = Math.min(this.tileRows - 1, Math.floor((rect.y1 + margin) / this.tileSize));
    for (let ty = ty0; ty <= ty1; ty += 1) {
      for (let tx = tx0; tx <= tx1; tx += 1) this.dirtyKeys.add(this.key(tx, ty));
    }
  }

  startStroke(options = {}) {
    if (this.activeStroke) this.finishStroke();
    const radius = Number(options.radius ?? options.size ?? 8);
    this.activeStroke = {
      id: this.nextStrokeId++,
      options: {
        radius: Number.isFinite(radius) && radius > 0 ? radius : 8,
        mode: options.mode ?? 'cover',
        value: options.value,
      },
      before: new Map(),
      rect: null,
      last: null,
    };
    return this.activeStroke;
  }

  extendStroke(x, y) {
    const point = pointCoordinates(arguments.length === 1 ? x : {x, y});
    const stroke = this.activeStroke ?? this.startStroke();
    if (!stroke.last) this.dab(point.x, point.y, stroke);
    else this.line(stroke.last, point, stroke);
    stroke.last = point;
    return this;
  }

  dab(x, y, stroke = this.activeStroke) {
    if (!stroke) throw new Error('尚未开始笔触。');
    const {radius, mode, value} = stroke.options;
    const target = brushTarget(mode, value);
    const xMin = Math.max(0, Math.floor(x - radius));
    const xMax = Math.min(this.width - 1, Math.ceil(x + radius));
    const yMin = Math.max(0, Math.floor(y - radius));
    const yMax = Math.min(this.height - 1, Math.ceil(y + radius));
    let rect = stroke.rect;
    let dabRect = null;
    let changed = false;

    for (let py = yMin; py <= yMax; py += 1) {
      for (let px = xMin; px <= xMax; px += 1) {
        const dx = px - x;
        const dy = py - y;
        if (dx * dx + dy * dy > radius * radius + 1e-9) continue;
        if (this.source.getAlpha(px, py) === target) continue;

        const block = this.source.blockAt(px, py);
        if (!stroke.before.has(block.key)) stroke.before.set(block.key, this.source.copyBlock(block.key));
        this.source.setAlpha(px, py, target);
        changed = true;

        if (!dabRect) dabRect = {x0: px, y0: py, x1: px, y1: py};
        else {
          dabRect.x0 = Math.min(dabRect.x0, px);
          dabRect.y0 = Math.min(dabRect.y0, py);
          dabRect.x1 = Math.max(dabRect.x1, px);
          dabRect.y1 = Math.max(dabRect.y1, py);
        }
        if (!rect) rect = {x0: px, y0: py, x1: px, y1: py};
        else {
          rect.x0 = Math.min(rect.x0, px);
          rect.y0 = Math.min(rect.y0, py);
          rect.x1 = Math.max(rect.x1, px);
          rect.y1 = Math.max(rect.y1, py);
        }
      }
    }

    if (changed) {
      stroke.rect = rect;
      // Mark only this dab's footprint.  The stroke-level rect is retained for
      // undo, but live flushes must not recompute the entire accumulated path.
      this.markRect(dabRect);
    }
    return changed;
  }

  line(from, to, stroke) {
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    const step = Math.max(1, stroke.options.radius / 2);
    const steps = Math.max(1, Math.ceil(distance / step));
    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      this.dab(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, stroke);
    }
  }

  finishStroke() {
    const stroke = this.activeStroke;
    if (!stroke) return null;
    this.activeStroke = null;
    if (stroke.before.size === 0) return null;

    const entry = {
      id: stroke.id,
      before: stroke.before,
      rect: stroke.rect,
      radius: stroke.options.radius,
      mode: stroke.options.mode,
      revision: this.revision + 1,
    };
    this.history.push(entry);
    if (this.maxUndo > 0 && this.history.length > this.maxUndo) {
      const removed = this.history.shift();
      removed.before.clear();
    }
    this.revision += 1;
    return entry;
  }

  stroke(points, options = {}) {
    this.startStroke(options);
    for (const point of points) {
      const p = pointCoordinates(point);
      this.extendStroke(p.x, p.y);
    }
    const entry = this.finishStroke();
    const updates = this.flushDirty();
    return {entry, updates, tiles: updates.map(update => update.tile)};
  }

  undo() {
    const entry = this.history.pop();
    if (!entry) return null;
    for (const [key, snapshot] of entry.before) this.source.restoreBlock(key, snapshot);
    entry.before.clear();
    this.revision += 1;
    this.markRect(entry.rect);
    return entry;
  }

  setSettings(settings) {
    this.config = preferences(settings);
    this.cache.clear();
    this.dirtyKeys.clear();
    this.revision += 1;
    return this;
  }

  flushDirty(onTile) {
    const keys = [...this.dirtyKeys];
    this.dirtyKeys.clear();
    const updates = [];
    for (const key of keys) {
      this.cache.delete(key);
      const tile = this.ensureTile(key);
      const changes = this.publishMaps(tile);
      const update = {key, tile, changes};
      updates.push(update);
      if (onTile) onTile(tile, changes);
    }
    return updates;
  }

  publishMaps(tile) {
    const height = mapSignature(tile.heightMap);
    const normal = mapSignature(tile.normalMap);
    const previous = this.publishedMaps.get(tile.key) ?? {};
    const changes = {
      height: previous.height !== height,
      normal: previous.normal !== normal,
      any: false,
    };
    changes.any = changes.height || changes.normal;
    this.publishedMaps.set(tile.key, {height, normal});
    return changes;
  }

  primeFromBake(result) {
    for (const key of this.allKeys()) {
      const [tx, ty] = key.split(':').map(Number);
      const tile = this.tileFromBake(result, tx, ty);
      this.publishMaps(tile);
    }
    return this;
  }

  allocateTile(tx, ty, bounds) {
    const {x0, y0, x1, y1} = bounds;
    const w = x1 - x0;
    const h = y1 - y0;
    return {
      key: this.key(tx, ty), tx, ty, x0, y0, x1, y1, w, h,
      mask: new Uint8Array(w * h),
      distance: new Float64Array(w * h),
      distanceSign: new Int8Array(w * h),
      heights: new Float64Array(w * h),
      normals: new Float32Array(w * h * 3),
      heightMap: new Uint8ClampedArray(w * h * 4),
      normalMap: new Uint8ClampedArray(w * h * 4),
    };
  }

  copyPixelOutputs(tile, sourceResult, sourceIndex, tileIndex) {
    tile.mask[tileIndex] = sourceResult.mask[sourceIndex];
    tile.heights[tileIndex] = sourceResult.heights[sourceIndex];
    tile.normals.set(sourceResult.normals.subarray(sourceIndex * 3, sourceIndex * 3 + 3), tileIndex * 3);
    tile.heightMap.set(sourceResult.heightMap.data.subarray(sourceIndex * 4, sourceIndex * 4 + 4), tileIndex * 4);
    tile.normalMap.set(sourceResult.normalMap.data.subarray(sourceIndex * 4, sourceIndex * 4 + 4), tileIndex * 4);
    storeDistance(sourceResult.distance[sourceIndex], this.config.width, tile.distance, tile.distanceSign, tileIndex);
  }

  tileFromBake(result, tx, ty) {
    const bounds = this.tileBounds(tx, ty);
    const tile = this.allocateTile(tx, ty, bounds);
    for (let y = tile.y0; y < tile.y1; y += 1) {
      for (let x = tile.x0; x < tile.x1; x += 1) {
        const tileIndex = (y - tile.y0) * tile.w + (x - tile.x0);
        const sourceIndex = y * result.width + x;
        this.copyPixelOutputs(tile, result, sourceIndex, tileIndex);
      }
    }
    tile.signature = tileSignature(tile);
    tile.bytes = tileByteSize(tile);
    return tile;
  }

  computeTile(tx, ty) {
    const bounds = this.tileBounds(tx, ty);
    const margin = this.dependencyMargin();
    const cx0 = Math.max(0, bounds.x0 - margin);
    const cy0 = Math.max(0, bounds.y0 - margin);
    const cx1 = Math.min(this.width, bounds.x1 + margin);
    const cy1 = Math.min(this.height, bounds.y1 + margin);
    const cw = cx1 - cx0;
    const ch = cy1 - cy0;
    const alpha = this.source.readRect(cx0, cy0, cw, ch);
    const patch = bakeFields({width: cw, height: ch, alpha}, this.config);
    const tile = this.allocateTile(tx, ty, bounds);

    for (let y = tile.y0; y < tile.y1; y += 1) {
      for (let x = tile.x0; x < tile.x1; x += 1) {
        const tileIndex = (y - tile.y0) * tile.w + (x - tile.x0);
        const patchIndex = (y - cy0) * cw + (x - cx0);
        this.copyPixelOutputs(tile, patch, patchIndex, tileIndex);
      }
    }
    tile.signature = tileSignature(tile);
    tile.bytes = tileByteSize(tile);
    return tile;
  }

  ensureTile(key) {
    const cached = this.cache.get(key);
    if (cached) return cached;
    const [tx, ty] = key.split(':').map(Number);
    const tile = this.computeTile(tx, ty);
    this.cache.set(key, tile);
    return tile;
  }

  probe(x, y) {
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= this.width || y >= this.height) {
      throw new Error('探针坐标超出图像范围。');
    }
    const tile = this.tileAt(x, y);
    const index = (y - tile.y0) * tile.w + (x - tile.x0);
    const outOfRange = Number.isNaN(tile.distance[index]);
    return {
      x, y,
      inside: Boolean(tile.mask[index]),
      distance: outOfRange ? null : tile.distance[index],
      distanceSign: tile.distanceSign[index],
      distanceRange: this.config.width,
      outOfRange,
      height: tile.heights[index],
      normal: Array.from(tile.normals.subarray(index * 3, index * 3 + 3)),
    };
  }

  report() {
    return reportDocument(this);
  }

  /** Explicit whole-draft materialization for external oracles/export adapters. */
  toImage() {
    const data = new Uint8ClampedArray(this.width * this.height * 4);
    for (let y = 0; y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) {
        const alpha = this.source.getAlpha(x, y);
        const i = (y * this.width + x) * 4;
        data[i + 3] = alpha;
      }
    }
    return {width: this.width, height: this.height, data};
  }

  memory() {
    let undoBytes = 0;
    for (const entry of this.history) {
      for (const snapshot of entry.before.values()) undoBytes += snapshot.byteLength;
    }
    return {
      sourceBytes: this.source.bytes,
      derivedCacheBytes: this.cache.bytes,
      undoSnapshotBytes: undoBytes,
      residentBytes: this.source.bytes + this.cache.bytes,
      cacheTiles: this.cache.size,
      historyEntries: this.history.length,
      budgetBytes: this.workOrder.maxBytes,
      maxTiles: this.workOrder.maxTiles,
    };
  }
}

export function createTileEditor(source, settings, options) {
  return new TileEditor(source, settings, options);
}

export class TileDocument extends TileEditor {}
