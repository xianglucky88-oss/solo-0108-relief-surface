import {gradient} from './gradient.js';
import {normal} from './vectors.js';
export function normals(values,w,h){
  const result=new Float32Array(w*h*3);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const [dx,dy]=gradient(values,w,h,x,y);
    result.set(normal([-dx || 0,dy || 0,1]),(y*w+x)*3);
  }
  return result;
}
