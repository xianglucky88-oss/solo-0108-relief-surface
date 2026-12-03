import {probe} from '../domain/probe.js';
import {definitionList} from './elements.js';
export function showProbe(node,result,x,y){
  const point=probe(result,x,y), clean=value=>Number.isFinite(value)?value.toFixed(2):'无轮廓';
  node.replaceChildren(definitionList([['像素',`${x}，${y}`],['轮廓距离',clean(point.distance)],['高度',clean(point.height)],['法向',point.normal.map(clean).join('，')]]));
}
