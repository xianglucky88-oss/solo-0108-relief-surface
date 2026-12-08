import {compose, inspect as inspectBadge, inspectCell, section as sectionOf, shade, reopen} from '../domain/badge.js';
import {badge} from '../domain/sample.js';
import {sectionLight} from '../domain/workorder.js';
import {rgba} from '../domain/raster.js';

// Fixtures: rectangular sheets on a shared 24-grid, kept small so the
// checks stay fast and every exposure boundary is easy to reason about.
const size = 24;
const sheet = (x0, x1, y0 = 2, y1 = 22) => {
  const image = rgba(size, size);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) image.data[(y * size + x) * 4 + 3] = 255;
  return image;
};
const order = (layers, extra = {}) => ({
  format: 'badge-workorder/1', unit: 'mm', threshold: 128,
  grid: { width: size, height: size }, layers, ...extra
});
const normalAt = (result, x, y) =>
  Array.from(result.combined.subarray((y * size + x) * 3, (y * size + x) * 3 + 3));
const flat = value => Math.abs(value[0]) < 1e-6 && Math.abs(value[1]) < 1e-6 && value[2] > 0;

export const badgeChecks = {
  // Shared grid: mismatched sheets are refused before any thickness is added.
  grid() {
    const good = order([{ id: 'A', tiers: [1] }]);
    assertNotNull(compose(good, [sheet(2, 12)]));
    const wrong = rgba(size - 1, size);
    let message = null;
    try { compose(order([{ id: 'A', tiers: [1] }, { id: 'B', tiers: [0] }]), [sheet(2, 12), wrong]); }
    catch (error) { message = error.message; }
    assertMessage(message, '共网格');
  },

  // Base thickness only ever goes to real stock: a sheet with no material
  // never lifts the total nor shows a base.
  stock() {
    const empty = rgba(size, size);
    const result = compose(order([{ id: 'A', tiers: [0] }, { id: 'B', tiers: [0, 3] }]), [sheet(2, 12), empty]);
    assertNotNull(result);
    assertEqual(result.totalBase, 0);
    assertEqual(result.shows[1].area, 0);
    assertEqual(result.bases[1], 0);
  },

  // Highest total base thickness wins nothing above it: the higher received sheet
  // is the visible top and the lower sheet is hidden underneath.
  tallest() {
    const result = compose(order([
      { id: 'A', name: '铜', tiers: [4] },
      { id: 'B', name: '银', tiers: [0] }
    ]), [sheet(2, 14), sheet(8, 20)]);
    assertNotNull(result);
    assertEqual(result.bases[0], 4);
    assertEqual(result.bases[1], 0);
    assertEqual(inspectCell(result, 10, 10).material, '铜');
    assertEqual(result.shows[1].flags[10 * size + 10], 0);
    assertAtLeast(result.shows[1].area, 1);
  },

  // A shared plane must be legal for every layer on it. Here both tiers tie,
  // and a region allows only copper, so the silver sheet cannot be lawfully
  // flush and no combination qualifies.
  tie() {
    const result = compose(order([
      { id: 'A', name: '铜', tiers: [2] },
      { id: 'B', name: '银', tiers: [2] }
    ], { regions: [{ x: 0, y: 0, width: size, height: size, materials: ['A'] }] }), [sheet(2, 14), sheet(6, 18)]);
    assertNull(result);
    const allowed = compose(order([
      { id: 'A', name: '铜', tiers: [2] },
      { id: 'B', name: '银', tiers: [2] }
    ]), [sheet(2, 14), sheet(6, 18)]);
    assertNotNull(allowed);
    assertEqual(allowed.totalBase, 4);
  },

  // Contact counts only where two layers are both real and their received
  // surfaces sit within the height gap; disjoint sheets give no contact and
  // fail the area floor.
  contact() {
    const pass = compose(order([
      { id: 'A', tiers: [0] }, { id: 'B', tiers: [0] }
    ], { contact: { maxGap: 0.5, minArea: 10 } }), [sheet(2, 14), sheet(8, 20)]);
    assertNotNull(pass);
    assertAtLeast(pass.contact, 10);
    const fail = compose(order([
      { id: 'A', tiers: [0] }, { id: 'B', tiers: [0] }
    ], { contact: { maxGap: 0.5, minArea: 10 } }), [sheet(2, 10), sheet(14, 22)]);
    assertNull(fail);
  },

  // Cells whose sheets are further apart than the gap do not count as contact.
  gap() {
    const result = compose(order([
      { id: 'A', tiers: [3] }, { id: 'B', tiers: [0] }
    ], { contact: { maxGap: 1, minArea: 0 } }), [sheet(2, 14), sheet(8, 20)]);
    assertNotNull(result);
    assertEqual(result.contact, 0);
    assertAtLeast(result.rejected, 1);
  },

  // The chosen combination has the smallest total base thickness that
  // qualifies. With two equal-tier options the cheaper one wins.
  cheapest() {
    const result = compose(order([
      { id: 'A', tiers: [0, 2] }, { id: 'B', tiers: [0, 2] }
    ], { contact: { maxGap: 0.1, minArea: 5 } }), [sheet(2, 14), sheet(8, 20)]);
    assertNotNull(result);
    assertEqual(result.totalBase, 0);
    assertDeepEqual(result.bases, [0, 0]);
  },

  // No qualifying thickness combination keeps the previous product: compose
  // returns null rather than inventing one.
  retain() {
    const impossible = compose(order([
      { id: 'A', tiers: [0] }, { id: 'B', tiers: [4] }
    ], { contact: { maxGap: 1, minArea: 5 } }), [sheet(2, 14), sheet(8, 20)]);
    assertNull(impossible);
  },

  // A one-sided exposed neighbour still gives a slope, and a lone exposed top
  // has no neighbour and therefore reads flat.
  slope() {
    const result = compose(order([
      { id: 'A', tiers: [0], relief: { width: 2, depth: 1.2 } }
    ]), [sheet(2, 12)]);
    assertNotNull(result);
    const leftEdge = normalAt(result, 2, 10), middle = normalAt(result, 6, 10);
    assertNotFlat(leftEdge);
    assertFlat(middle);
    const lone = rgba(size, size);
    lone.data[(10 * size + 10) * 4 + 3] = 255;
    const single = compose(order([{ id: 'A', tiers: [0] }, { id: 'B', tiers: [0] }], { contact: { maxGap: 1, minArea: 0 } }), [lone, rgba(size, size)]);
    assertNotNull(single);
    assertFlat(normalAt(single, 10, 10));
  },

  // A genuine step between two layers is a true vertical wall: its normal has
  // no upward component and leans toward the lower cell, so the riser lights
  // from the direction it actually faces.
  wall() {
    const result = compose(order([
      { id: 'A', name: '铜', tiers: [4], relief: { width: 1, depth: 0 } },
      { id: 'B', name: '银', tiers: [0], relief: { width: 1, depth: 0 } }
    ], { contact: { maxGap: 1, minArea: 0 }, section: { axis: 'row', at: 10, side: 'positive' } }),
    [sheet(2, 12), sheet(12, 22)]);
    assertNotNull(result);
    assertAtLeast(result.walls.length, 1);
    const high = 10 * size + 11;
    const wallNormal = normalAt(result, 11, 10);
    assertEqual(wallNormal[2], 0);
    assertEqual(wallNormal[0], 1);
    const east = shade(result, 0, 30), west = shade(result, 180, 30);
    assertAtLeast(east.data[high * 4], west.data[high * 4] + 20);
  },

  // Flush cells on a layer's own plane read flat; the inspection pass checks
  // every layer's flush tops against the normals it exported.
  flush() {
    const result = compose(order([
      { id: 'A', name: '铜', tiers: [2], relief: { width: 2, depth: 1 } },
      { id: 'B', name: '银', tiers: [0], relief: { width: 2, depth: 0 } }
    ], { contact: { maxGap: 2, minArea: 0 } }), [sheet(2, 12), sheet(10, 20)]);
    assertNotNull(result);
    for (const layer of inspectBadge(result)) {
      assertEqual(layer.flush, layer.flushOk);
    }
  },

  // Remaining off the top plane does not tilt: a hidden sheet's face is
  // covered, so the visible normal comes from the owner layer only.
  expose() {
    const result = compose(order([
      { id: 'A', name: '铜', tiers: [4], relief: { width: 2, depth: 1 } },
      { id: 'B', name: '银', tiers: [0], relief: { width: 2, depth: 1 } }
    ], { contact: { maxGap: 1, minArea: 0 } }), [sheet(2, 16), sheet(6, 20)]);
    assertNotNull(result);
    const onlyCu = result.owner[10 * size + 9];
    assertEqual(result.layers[onlyCu].material, '铜');
    assertFlat(normalAt(result, 9, 10));
  },

  // The section follows the work order's cut line and reports the received
  // surface only, so hidden sheets never appear in the profile.
  cut() {
    const result = compose(order([
      { id: 'A', name: '铜', tiers: [4] }, { id: 'B', name: '银', tiers: [0] }
    ], { section: { axis: 'row', at: 10, side: 'negative' }, contact: { maxGap: 1, minArea: 0 } }), [sheet(2, 14), sheet(8, 20)]);
    assertNotNull(result);
    assertEqual(sectionLight(result.order), 180);
    const profile = sectionOf(result);
    assertEqual(profile.at, 10);
    assertEqual(profile.samples.length, size);
    const covered = profile.samples.filter(sample => sample.height != null);
    assertAtLeast(covered.length, 1);
    for (const sample of covered) assertAtMost(sample.height, result.scale);
  },

  // Re-opening keeps the chosen bases and surfaces but re-shades from a new
  // light direction without changing thickness.
  reopen() {
    const result = compose(order([
      { id: 'A', name: '铜', tiers: [2], relief: { width: 2, depth: 1 } }, { id: 'B', name: '银', tiers: [0] }
    ], { contact: { maxGap: 1, minArea: 0 } }), [sheet(2, 14), sheet(8, 20)]);
    assertNotNull(result);
    const again = reopen(result.order, result.layers, result.bases);
    assertDeepEqual(again.bases, result.bases);
    assertDeepEqual(Array.from(again.tops), Array.from(result.tops));
    assertEqual(again.totalBase, result.totalBase);
    assertEqual(again.contact, result.contact);
    assertEqual(again.coverage.reduce((a, c) => a + c, 0), result.coverage.reduce((a, c) => a + c, 0));
  },

  // The shipped sample composes cleanly and every flush top is level.
  sample() {
    const { order: sampleOrder, sheets } = badge(80);
    const result = compose(sampleOrder, sheets);
    assertNotNull(result);
    assertAtLeast(result.contact, sampleOrder.contact.minArea);
    for (const layer of inspectBadge(result)) assertEqual(layer.flush, layer.flushOk);
  }
};

function assertNotNull(value) { if (value == null) throw new Error('期望得到成品，实际没有合格组合。'); }
function assertNull(value) { if (value != null) throw new Error('期望保留上件，实际生成了成品。'); }
function assertEqual(actual, expected) { if (actual !== expected) throw new Error(`期望 ${expected}，实际 ${actual}。`); }
function assertMessage(actual, fragment) { if (!actual || !actual.includes(fragment)) throw new Error(`期望错误包含 ${fragment}，实际 ${actual}。`); }
function assertAtLeast(actual, floor) { if (!(actual >= floor)) throw new Error(`期望不小于 ${floor}，实际 ${actual}。`); }
function assertAtMost(actual, ceiling) { if (!(actual <= ceiling)) throw new Error(`期望不大于 ${ceiling}，实际 ${actual}。`); }
function assertDeepEqual(actual, expected) { if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}。`); }
function assertFlat(normal) { if (!flat(normal)) throw new Error(`期望平顶，实际法线 ${JSON.stringify(normal)}。`); }
function assertNotFlat(normal) { if (flat(normal)) throw new Error('期望带坡法线，实际为平顶。'); }
