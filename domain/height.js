import {profile} from './profile.js';
export function height(distance,width,depth,shape){return Float64Array.from(distance,d=>depth*profile(d/width,shape));}
