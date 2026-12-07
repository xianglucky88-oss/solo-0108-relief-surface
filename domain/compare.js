import {physicalNormals} from './physical.js';
import {dot,angle} from './vectors.js';
// 对照上下文：原面只按物理格距重算一次法线，供逐个解码面评价复用。
export function prepare(heights,mask,w,h,spacing){
  return {w,h,mask,original:heights,spacing:[...spacing],normals:physicalNormals(heights,w,h,spacing[0],spacing[1])};
}
// 评价解码面：逐实料格求高差与重算法线夹角，定位最大角差来源。
export function evaluate(context,decoded,perCell=false){
  const {w,h,mask,original,normals}=context, n=w*h;
  const decodedNormals=physicalNormals(decoded,w,h,context.spacing[0],context.spacing[1]);
  const angles=perCell?new Float64Array(n):null, diff=perCell?new Float64Array(n):null;
  let sumError=0,maxError=0,minDot=Infinity,worst=-1;
  for(let i=0;i<n;i++){
    if(!mask[i])continue;
    const error=Math.abs(decoded[i]-original[i]);
    sumError+=error;
    if(error>maxError)maxError=error;
    const d=dot(normals.subarray(i*3,i*3+3),decodedNormals.subarray(i*3,i*3+3));
    if(d<minDot){minDot=d;worst=i;}
    if(perCell){diff[i]=decoded[i]-original[i];angles[i]=angle(normals.subarray(i*3,i*3+3),decodedNormals.subarray(i*3,i*3+3));}
  }
  const maxAngle=worst<0?0:Math.acos(Math.max(-1,Math.min(1,minDot)))*180/Math.PI;
  return {maxAngle,worst,worstXY:worst<0?null:[worst%w,Math.floor(worst/w)],sumError,maxError,angles,diff,decodedNormals};
}
// 原面与解码面对照，并按工单核对须精确的量具点。
export function compare(heights,mask,w,h,decoded,spacing,gauges=[]){
  const evaluation=evaluate(prepare(heights,mask,w,h,spacing),decoded,true);
  evaluation.gauges=gauges.map(([x,y])=>{
    const i=y*w+x;
    return {x,y,original:heights[i],decoded:decoded[i],exact:decoded[i]===heights[i]};
  });
  return evaluation;
}
