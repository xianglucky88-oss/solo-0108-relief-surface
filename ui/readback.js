import {probe} from '../domain/probe.js';
import {definitionList} from './elements.js';
export function showProbe(node,result,x,y,parcel){
  const point=probe(result,x,y), clean=value=>Number.isFinite(value)?value.toFixed(2):'无轮廓';
  const rows=[['像素',`${x}，${y}`],['轮廓距离',clean(point.distance)],['高度',clean(point.height)],['法向',point.normal.map(clean).join('，')]];
  if(parcel){
    const i=y*result.width+x, inside=Boolean(result.mask[i]);
    rows.push(['解码高度',clean(parcel.decoded.heights[i])],['高差',inside?parcel.evaluation.diff[i].toFixed(4):'—'],['重算角差',inside?`${parcel.evaluation.angles[i].toFixed(4)}°`:'—']);
  }
  node.replaceChildren(definitionList(rows));
}
