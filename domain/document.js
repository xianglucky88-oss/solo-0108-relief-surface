import {applyStroke, restoreInk, inkedFaces} from './ink.js';

// 同构环境的 SHA-256（浏览器与 Node 22 均可用），不可用时回退到 FNV 指纹。
export async function fingerprint(image) {
  const bytes = new Uint8Array(image.data);
  if (globalThis.crypto?.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  let h1 = 0x811c9dc5;
  for (const b of bytes) { h1 ^= b; h1 = Math.imul(h1, 0x01000193) >>> 0; }
  return `fnv-${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

// 墨记文档：墨不改覆盖和拾取，故只记录工单、源料指纹与笔画/着墨面。
export async function makeDocument({image, config, order, mesh, strokes}) {
  return {
    format: 'relief-ink/1',
    source: {width: image.width, height: image.height, fingerprint: await fingerprint(image)},
    bake: config,
    order,
    strokes: strokes.map(s => ({...s, tip: [...s.tip]})),
    inkFaces: inkedFaces(mesh),
    faceCount: mesh.triangles.length
  };
}

// 重开：换相机仍照常遮挡（相机不入库），按文档笔画在重建网格上重放并校验快照一致。
export function reopenDocument(mesh, doc) {
  if (doc.faceCount !== mesh.triangles.length) {
    throw new Error('墨记面数与当前浮雕不一致，源料或烘焙参数可能已变更。');
  }
  for (const stroke of doc.strokes) {
    applyStroke(mesh, stroke.seedFace, stroke.tip, stroke.radius, stroke.crease);
  }
  const replayed = new Set(inkedFaces(mesh));
  const stored = new Set(doc.inkFaces);
  if (replayed.size !== stored.size || [...replayed].some(id => !stored.has(id))) {
    restoreInk(mesh, doc.inkFaces); // 重放不一致时回退到快照，保证落笔不丢
    return {ok: false, restoredFromSnapshot: true};
  }
  return {ok: true, restoredFromSnapshot: false};
}

export async function verifySource(image, doc) {
  if (image.width !== doc.source.width || image.height !== doc.source.height) return false;
  return (await fingerprint(image)) === doc.source.fingerprint;
}
