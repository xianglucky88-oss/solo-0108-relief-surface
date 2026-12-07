// 硬影反推领域入口（浏览器与 Node 均可直接 import，核心不依赖 Node API）。
export {normalizeOrder, WorkOrderError, parseLabel, parseDirection} from './contract.js';
export {
  simulateLabelsScaled, labelAtScaled, physicalNormals, physicalShadowMask,
  renderDraft, renderAmbiguityMap, renderHeightGray, renderNormalMap, heightsMm,
} from './geometry.js';
export {
  buildCsp, findModel, optimize, analyzeOrder, diagnose, verifyModel,
  ConflictError, classifyNewLight, observationExtra,
} from './solver.js';
export {runWorkOrder, probeCsv, REPORT_FORMAT, CONFLICT_FORMAT} from './proof.js';
