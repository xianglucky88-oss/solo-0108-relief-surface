import {decode} from '../domain/deliver.js';
import {compare} from '../domain/compare.js';
import {preview} from '../domain/preview.js';
import {paint} from './raster-io.js';
import {definitionList} from './elements.js';

// 重开同规格交件：独立解码后与当前校样对照，以工单实算量具点。
export function openParcel(file,result,gauges=[]){
  const decoded=decode(file);
  if(decoded.width!==result.width||decoded.height!==result.height)throw new Error('交件尺寸与当前校样不符。');
  const evaluation=compare(result.heights,result.mask,result.width,result.height,decoded.heights,decoded.spacing,gauges);
  return {file,decoded,evaluation};
}

const fixed=(value,digits)=>Number.isFinite(value)?value.toFixed(digits):'—';

// 交件对照面板：码数、最大实料角差及其来源、绝对高差之和、量具点核对、按工单容差判定。
export function showDelivery(node,parcel,order){
  const {file,evaluation}=parcel, rows=[['码数',`${file.codebook.length-1} 个实料码`]];
  if(evaluation.worstXY)rows.push(['最大实料角差',`${fixed(evaluation.maxAngle,4)}°`],['角差来源',`(${evaluation.worstXY[0]}，${evaluation.worstXY[1]})`]);
  rows.push(['绝对高差之和',fixed(evaluation.sumError,4)],['最大高差',fixed(evaluation.maxError,4)]);
  if(evaluation.gauges.length)rows.push(['量具点',evaluation.gauges.map(g=>`(${g.x}，${g.y}) ${g.exact?'精确':'失准'}`).join('；')]);
  if(order)rows.push(['高度容差判定',`${fixed(evaluation.maxError,4)} ≤ ${order.heightTolerance} ${evaluation.maxError<=order.heightTolerance?'符合':'超出'}`],
    ['角度容差判定',`${fixed(evaluation.maxAngle,4)} ≤ ${order.angleTolerance} ${evaluation.maxAngle<=order.angleTolerance+1e-4?'符合':'超出'}`]);
  node.replaceChildren(definitionList(rows));
}

export function showMismatch(node,mismatch){
  node.replaceChildren(definitionList([['失配',mismatch.message],['处理','保留原高精度校样，未生成交件。']]));
}

// 解码面斜光校样：红色标记角差来源，蓝色标记量具点。
export function paintDecoded(canvas,parcel,azimuth,elevation,gauges=[]){
  const {decoded,evaluation}=parcel;
  paint(canvas,preview({width:decoded.width,height:decoded.height,mask:decoded.coverage,normals:evaluation.decodedNormals},azimuth,elevation));
  const context=canvas.getContext('2d');
  for(const g of evaluation.gauges.length?evaluation.gauges:gauges){
    context.fillStyle=g.exact===false?'#ff9f0a':'#0a84ff';
    context.fillRect(g.x,g.y,1,1);
  }
  if(evaluation.worstXY){
    context.fillStyle='#ff3b30';
    context.fillRect(Math.max(0,evaluation.worstXY[0]-1),Math.max(0,evaluation.worstXY[1]-1),3,3);
  }
}
