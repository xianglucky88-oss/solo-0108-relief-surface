import {workorder} from '../domain/workorder.js';
// 读取工单表单：代表高与量具点用空白/逗号分隔，量具点写作 x,y。
export function readWorkorder(form){
  const e=form.elements;
  const levels=e.levels.value.split(/[\s,;]+/).filter(Boolean).map(Number);
  const text=e.gauges.value.trim();
  const gauges=(text?text.split(/[\s;]+/):[]).map(pair=>pair.split(',').map(Number));
  return workorder({levels,maxCodes:Number(e.maxCodes.value),heightTolerance:Number(e.heightTolerance.value),
    angleTolerance:Number(e.angleTolerance.value),spacing:[Number(e.spacingX.value),Number(e.spacingY.value)],gauges});
}
