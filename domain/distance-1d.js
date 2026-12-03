import {envelope} from './parabola.js';
export function squaredLine(values){
  const {sites,starts}=envelope(values), result=new Float64Array(values.length);
  if(!sites.length)return result.fill(Infinity);
  let site=0;
  for(let x=0;x<values.length;x++){
    while(site+1<sites.length && starts[site+1]<x)site++;
    result[x]=(x-sites[site])**2+values[sites[site]];
  }
  return result;
}
