import {probe} from '../domain/probe.js';
import {definitionList} from './elements.js';

const clean = value => Number.isFinite(value) ? value.toFixed(2) : '无轮廓';

export function showProbe(node,result,x,y){
  const point=probe(result,x,y);
  node.replaceChildren(definitionList([['像素',`${x}，${y}`],['轮廓距离',clean(point.distance)],['高度',clean(point.height)],['法向',point.normal.map(clean).join('，')]]));
}

export function showProbePoint(node,point){
  const distance = point.distance == null
    ? `${point.distanceSign > 0 ? '≥' : point.distanceSign < 0 ? '≤' : '—'} ${Number(point.distanceRange).toFixed(2)}（超量程，仅存符号）`
    : clean(point.distance);
  node.replaceChildren(definitionList([
    ['像素',`${point.x}，${point.y}`],
    ['覆盖',point.inside ? '是' : '否'],
    ['轮廓距离',distance],
    ['高度',clean(point.height)],
    ['法向',point.normal.map(clean).join('，')],
  ]));
}
