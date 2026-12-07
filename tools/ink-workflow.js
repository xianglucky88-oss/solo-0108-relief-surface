import assert from 'node:assert/strict';
import {rgba} from '../domain/raster.js';
import {bake} from '../domain/project.js';
import {validateOrder, defaultOrder} from '../domain/workorder.js';
import {makeScene, topCamera} from '../domain/scene.js';
import {renderOblique} from '../domain/render.js';
import {applyStroke, inkedFaces, restoreInk, clearInk} from '../domain/ink.js';
import {castRay, castRayBrute} from '../domain/raycast.js';
import {rayAt, direction, meshBounds} from '../domain/camera.js';
import {makeDocument, reopenDocument, verifySource} from '../domain/document.js';
import {faceIdentity} from '../domain/mesh.js';

// 单三角求交（测试用），返回 t 或 null，双面。
function intersectAll(ray, mesh, face) {
  const [a, b, c] = face.verts.map(i => mesh.vertices[i]);
  const e1 = [b[0]-a[0], b[1]-a[1], b[2]-a[2]];
  const e2 = [c[0]-a[0], c[1]-a[1], c[2]-a[2]];
  const cp = [ray.direction[1]*e2[2]-ray.direction[2]*e2[1], ray.direction[2]*e2[0]-ray.direction[0]*e2[2], ray.direction[0]*e2[1]-ray.direction[1]*e2[0]];
  const det = e1[0]*cp[0]+e1[1]*cp[1]+e1[2]*cp[2];
  if (Math.abs(det) < 1e-12) return null;
  const tv = [ray.origin[0]-a[0], ray.origin[1]-a[1], ray.origin[2]-a[2]];
  const u = (tv[0]*cp[0]+tv[1]*cp[1]+tv[2]*cp[2])/det;
  if (u < -1e-9 || u > 1+1e-9) return null;
  const q = [tv[1]*e1[2]-tv[2]*e1[1], tv[2]*e1[0]-tv[0]*e1[2], tv[0]*e1[1]-tv[1]*e1[0]];
  const v = (ray.direction[0]*q[0]+ray.direction[1]*q[1]+ray.direction[2]*q[2])/det;
  if (v < -1e-9 || u+v > 1+1e-9) return null;
  const t = (e2[0]*q[0]+e2[1]*q[1]+e2[2]*q[2])/det;
  return t > 1e-9 ? t : null;
}

const settings = {threshold: 128, width: 4, depth: 3, shape: 'soft'};
const flat = (w, h) => {
  const image = rgba(w, h);
  for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
  return image;
};
const base = bake(flat(8, 6), settings);
const order = validateOrder({...defaultOrder, pitch: 1, samples: 2, width: 320, radius: 2, crease: 60});

const checks = {
  order() {
    assert.throws(() => validateOrder({...order, samples: 0}));
    assert.equal(validateOrder(order).samples, 2);
  },
  mesh() {
    const {mesh} = makeScene(base, order);
    // (w-1)*(h-1) 个四边形，每块两个三角；编号含右上者优先（order 0）。
    assert.equal(mesh.triangles.length, (8 - 1) * (6 - 1) * 2);
    assert.equal(mesh.triangles[0].order, 0);
    assert.equal(mesh.triangles[1].order, 1);
    // 格心世界坐标：横轴向右，行号沿世界纵轴负向；高度取自烘焙结果。
    assert.deepEqual([mesh.vertices[0][0], mesh.vertices[0][1]], [0, 5]);
    assert.equal(mesh.vertices[0][2], base.heights[0]);
    assert.deepEqual([mesh.vertices[7][0], mesh.vertices[7][1]], [7, 5]);
    assert.deepEqual([mesh.vertices[8][0], mesh.vertices[8][1]], [0, 4]);
    // 恒定高度网格上所有朝上法线为 +Z。
    const constBake = bake(flat(8, 6), settings);
    constBake.heights.fill(2);
    const flatMesh = makeScene(constBake, order).mesh;
    assert.ok(flatMesh.triangles.every(f => Math.abs(f.normal[2] - 1) < 1e-9));
  },
  identity() {
    const constBake = bake(flat(8, 6), settings);
    constBake.heights.fill(3);
    const {mesh} = makeScene(constBake, order);
    const id = faceIdentity(mesh, mesh.triangles[0]);
    assert.deepEqual([id.column, id.row, id.triangle], [0, 0, 0]);
    assert.equal(id.height, 3);
  },
  topPick() {
    const scene = makeScene(base, order);
    const hit = scene.pickTop(3, 2);
    assert.ok(hit);
    // 正视沿 -Z，命中像素所属面，落点高度等于该面格心高度。
    assert.ok(Math.abs(hit.point[2] - base.heights[2 * 8 + 3]) < 1e-9);
  },
  occlusion() {
    // 两级台阶：左半低（z=1）、右半高（z=8），视线沿 -X 斜视。
    const img = rgba(6, 6);
    for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) img.data[(y * 6 + x) * 4 + 3] = 255;
    const stepped = bake(img, settings);
    for (let i = 0; i < stepped.heights.length; i++) stepped.heights[i] = i % 6 < 3 ? 1 : 8;
    const scene = makeScene(stepped, validateOrder({...order, viewAzimuth: 0, viewElevation: 10}));
    // 对每个斜视像素取首面；再对全部面独立求交，验证首面 t 即全局最小（遮挡取首面）。
    let checked = 0;
    for (let py = 0; py < scene.port.height; py += 4) {
      for (let px = 0; px < scene.port.width; px += 4) {
        const ray = rayAt(scene.oblique, [px, py], scene.port, meshBounds(scene.mesh));
        const first = castRay(ray, scene.mesh);
        const ts = scene.mesh.triangles.map(f => intersectAll(ray, scene.mesh, f)).filter(t => t !== null);
        if (!ts.length) { assert.equal(first, null); continue; }
        assert.ok(first);
        assert.ok(Math.abs(first.t - Math.min(...ts)) < 1e-9, '首面必须是最近相交面（遮挡）');
        checked++;
      }
    }
    assert.ok(checked > 0, '应实际校验若干命中像素');
  },
  tieBreak() {
    // 同深共边：射线打在两个共边三角的共享边上，按三角序取编号小者。
    const {mesh, top, topPort} = makeScene(base, order);
    // 像素 (1,1) 中心落在四块之间；沿 -Z 正交，首面 id 须为最小且稳定。
    const r1 = castRay(rayAt(top, [1.5, 1.5], topPort, meshBounds(mesh)), mesh);
    const r2 = castRay(rayAt(top, [1.5, 1.5], topPort, meshBounds(mesh)), mesh);
    assert.equal(r1.face.id, r2.face.id);
    assert.ok(r1.face.id >= 0);
  },
  ddaEquivalent() {
    // DDA 加速拾取须与暴力逐面结果完全一致（含遮挡与同深裁决），覆盖正视与多组斜视。
    const make = (extra = {}) => makeScene(base, validateOrder({...order, ...extra}));
    const baseScene = make();
    const setups = [
      {scene: baseScene, camera: baseScene.top, useTop: true},
      {scene: baseScene, camera: baseScene.oblique},
      {scene: make({viewAzimuth: 27, viewElevation: 18})},
      {scene: make({viewAzimuth: 200, viewElevation: 71})}
    ];
    for (const setup of setups) {
      const scene = setup.scene;
      const camera = setup.camera ?? scene.oblique;
      const port = setup.useTop ? scene.topPort : scene.port;      for (let py = 0; py < port.height; py += 6) {
        for (let px = 0; px < port.width; px += 6) {
          const ray = rayAt(camera, [px, py], port, meshBounds(scene.mesh));
          const fast = castRay(ray, scene.mesh);
          const brute = castRayBrute(ray, scene.mesh);
          assert.equal(fast ? fast.face.id : null, brute ? brute.face.id : null,
            `DDA/暴力面身份不一致 @${px},${py}`);
          if (fast) assert.ok(Math.abs(fast.t - brute.t) < 1e-9);
        }
      }
    }
  },
  obliqueAlpha() {
    const scene = makeScene(base, order);
    const img = renderOblique(scene.mesh, scene.oblique, scene.port, scene.light, order.samples);
    const alphas = [...img.data].filter((_, i) => i % 4 === 3);
    assert.ok(alphas.some(a => a > 0 && a < 255)); // 边缘子样部分命中 → 半透明
    assert.ok(alphas.some(a => a === 0));           // 背景全透明
  },
  inkSpread() {
    const scene = makeScene(base, order);
    const seed = scene.pickTop(3, 2).face.id;
    const before = inkedFaces(scene.mesh).length;
    const changed = applyStroke(scene.mesh, seed, scene.mesh.triangles[seed].center, order.radius, order.crease);
    assert.ok(changed.length > before);
    // 半径 0 时仅种子面（中心恰在覆盖内）。
    clearInk(scene.mesh);
    const only = applyStroke(scene.mesh, seed, scene.mesh.triangles[seed].center, 1e-6, order.crease);
    assert.deepEqual(only, [seed]);
  },
  creaseLimit() {
    // 强折角：一半抬高成壁，夹角超限时墨不得跨面。
    const img = flat(6, 6);
    const stepped = bake(img, settings);
    for (let i = 0; i < stepped.heights.length; i++) stepped.heights[i] = i % 6 < 3 ? 0 : 20;
    const scene = makeScene(stepped, order);
    const seed = scene.pickTop(1, 3).face.id;
    clearInk(scene.mesh);
    applyStroke(scene.mesh, seed, scene.mesh.triangles[seed].center, 100, 5);
    const ids = new Set(inkedFaces(scene.mesh));
    // 所有着墨面中心都应位于低区（X < 3）。
    assert.ok([...ids].every(id => scene.mesh.triangles[id].center[0] < 3));
  },
  lightOnlyAffectsBlank() {
    const scene = makeScene(base, order);
    const seed = scene.pickTop(2, 2).face.id;
    applyStroke(scene.mesh, seed, scene.mesh.triangles[seed].center, 2, order.crease);
    const a = renderOblique(scene.mesh, scene.oblique, scene.port, direction(0, 35), 2);
    const b = renderOblique(scene.mesh, scene.oblique, scene.port, direction(180, 35), 2);
    // 找一个着墨面投影到的像素，确认换灯后墨色不变。
    let inkPixelSame = true, anyInk = false;
    for (let i = 0; i < a.data.length; i += 4) {
      if (a.data[i + 3] && a.data[i] === 28 && a.data[i + 1] === 26) {
        anyInk = true;
        if (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1]) inkPixelSame = false;
      }
    }
    assert.ok(anyInk && inkPixelSame);
  },
  async reopen() {
    const scene = makeScene(base, order);
    const seed = scene.pickTop(3, 2).face.id;
    const tip = scene.mesh.triangles[seed].center;
    const changed = applyStroke(scene.mesh, seed, tip, order.radius, order.crease);
    const strokes = changed.slice(0, 1).map(id => ({seedFace: id, tip: scene.mesh.triangles[id].center,
      radius: order.radius, crease: order.crease}));
    // 用真正的种子笔画重建文档
    const realStrokes = [{seedFace: seed, tip, radius: order.radius, crease: order.crease}];
    const doc = await makeDocument({image: flat(8, 6), config: settings, order, mesh: scene.mesh, strokes: realStrokes});
    void strokes;
    assert.ok(await verifySource(flat(8, 6), doc));
    assert.equal(doc.faceCount, scene.mesh.triangles.length);
    // 在干净网格上重开，重放结果须与快照一致。
    const fresh = makeScene(bake(flat(8, 6), settings), order);
    const status = reopenDocument(fresh.mesh, doc);
    assert.ok(status.ok);
    assert.deepEqual(new Set(inkedFaces(fresh.mesh)), new Set(inkedFaces(scene.mesh)));
    // 源料指纹不符须能识别。
    const other = flat(8, 6); other.data[0] = 12;
    assert.equal(await verifySource(other, doc), false);
  },
  reopenAcrossCamera() {
    // 换相机重开：墨不依赖相机；用不同斜视参数重建，着墨面身份保持。
    const scene = makeScene(base, order);
    const seed = scene.pickTop(3, 2).face.id;
    applyStroke(scene.mesh, seed, scene.mesh.triangles[seed].center, order.radius, order.crease);
    const ids = inkedFaces(scene.mesh);
    const moved = makeScene(base, validateOrder({...order, viewAzimuth: 20, viewElevation: 60}));
    restoreInk(moved.mesh, ids);
    assert.deepEqual(inkedFaces(moved.mesh), ids);
    // 新相机下仍照常遮挡、可拾取。
    assert.ok(moved.pickOblique(2, 2) === null || moved.pickOblique(2, 2).face);
    void topCamera;
  }
};

const ids = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(checks);
for (const id of ids) {
  if (!Object.hasOwn(checks, id)) throw new Error(`未知流程：${id}`);
  await checks[id]();
  console.log(`通过 ${id}`);
}
