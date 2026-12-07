import {alpha} from './alpha.js';
import {mask} from './mask.js';
import {signed} from './signed.js';
import {height} from './height.js';
import {normals} from './normals.js';
import {makeHeight,makeNormals} from './baking.js';
import {preferences} from './settings.js';

export function bakeFields({width:w,height:h,alpha:coverage},settings){
  const config=preferences(settings);
  const marks=mask(coverage,config.threshold), distance=signed(marks,w,h);
  const heights=height(distance,config.width,config.depth,config.shape), field=normals(heights,w,h);
  return {width:w,height:h,config,mask:marks,distance,heights,normals:field,heightMap:makeHeight(heights,w,h,config.depth),normalMap:makeNormals(field,w,h)};
}

export function bake(image,settings){
  const {width:w,height:h}=image;
  if(w<2||h<2||w>384||h>384)throw new Error('图像宽高须为 2–384 像素。');
  return bakeFields({width:w,height:h,alpha:alpha(image)},settings);
}
