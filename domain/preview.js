import {rgba} from './raster.js';
import {lighting,vector} from './light.js';
export function preview(result,azimuth,elevation){
  const w=result.width,h=result.height,out=rgba(w,h),light=vector(azimuth,elevation);
  for(let i=0;i<w*h;i++){
    const c=result.mask[i]?lighting(result.normals.subarray(i*3,i*3+3),light):0;
    out.data.set(result.mask[i]?[231*c,174*c,105*c,255]:[35,39,43,255],i*4);
  }
  return out;
}
