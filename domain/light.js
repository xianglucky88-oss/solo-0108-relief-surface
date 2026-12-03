import {dot} from './vectors.js';
export function vector(azimuth,elevation){
  const a=azimuth*Math.PI/180,b=elevation*Math.PI/180;
  return [Math.cos(a)*Math.cos(b),Math.sin(a)*Math.cos(b),Math.sin(b)];
}
export function lighting(normal,light){return 0.27+0.73*Math.max(0,dot(normal,light));}
