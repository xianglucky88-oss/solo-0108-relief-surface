import {squaredLine} from './distance-1d.js';
export function distances({width,height,values},inside){
  const horizontal=new Float64Array(width*height), column=new Float64Array(height), output=new Float64Array(width*height);
  for(let y=0;y<height;y++){
    const a=Float64Array.from(values.subarray(y*width,(y+1)*width),v=>v===inside?0:Infinity);
    horizontal.set(squaredLine(a),y*width);
  }
  for(let x=0;x<width;x++){
    for(let y=0;y<height;y++)column[y]=horizontal[y*width+x];
    const result=squaredLine(column);
    for(let y=0;y<height;y++)output[y*width+x]=result[y];
  }
  return output;
}
