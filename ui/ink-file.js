import {makeDocument, reopenDocument, verifySource} from '../domain/document.js';
import {saveJson} from './save.js';

// 保存墨记：含工单、源料指纹、笔画与着墨面快照，可跨工位重开。
export async function saveInk(scene, image, strokes) {
  const doc = await makeDocument({
    image, config: scene.result.config, order: scene.order,
    mesh: scene.mesh, strokes
  });
  saveJson(doc, '起棱工坊-墨记.json');
  return doc;
}

// 读取墨记文件文本。
export async function readInkFile(file) {
  if (!file) throw new Error('请选择墨记 JSON 文件。');
  const doc = JSON.parse(await file.text());
  if (doc.format !== 'relief-ink/1') throw new Error('墨记格式不被识别。');
  return doc;
}

// 在当前已烘焙结果上重开：先核源料指纹，再在重建网格上重放，换相机仍照常遮挡。
export async function reopenInk(scene, image, doc) {
  if (!(await verifySource(image, doc))) {
    throw new Error('源料指纹不符：请用与墨记相同的透明素材重新烘焙后再重开。');
  }
  const status = reopenDocument(scene.mesh, doc);
  return status;
}
