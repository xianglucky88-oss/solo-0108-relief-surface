import {padded} from './padding.js';
import {distances} from './distance.js';
export function signed(mask,w,h){
  const surface=padded(mask,w,h), foreground=distances(surface,1), background=distances(surface,0);
  return Float64Array.from(mask,(flag,i)=>{
    const at=(Math.floor(i/w)+1)*surface.width+(i%w)+1;
    return flag?Math.sqrt(background[at])-0.5:0.5-Math.sqrt(foreground[at]);
  });
}
