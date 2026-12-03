import {rgba} from './raster.js';
import {motif} from './motif.js';
export function demo(){
  const image=rgba(200,200);
  for(let y=0;y<200;y++)for(let x=0;x<200;x++)if(motif((x-99.5)/89,(y-99.5)/89))image.data.set([228,183,127,255],(y*200+x)*4);
  return image;
}
