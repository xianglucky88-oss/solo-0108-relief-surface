import {rgba,gray} from './raster.js';
export function makeHeight(values,w,h,scale){
  const result=rgba(w,h);
  for(let i=0;i<values.length;i++)gray(result,i,255*values[i]/scale);
  return result;
}
export function makeNormals(values,w,h){
  const result=rgba(w,h);
  for(let i=0;i<w*h;i++){
    for(let c=0;c<3;c++) result.data[i*4+c]=(values[i*3+c]*0.5+0.5)*255;
    result.data[i*4+3]=255;
  }
  return result;
}
