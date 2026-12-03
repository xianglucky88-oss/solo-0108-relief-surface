export function padded(mask,width,height){
  const row=width+2,col=height+2, result=new Uint8Array(row*col);
  for(let y=0;y<height;y++) result.set(mask.subarray(y*width,(y+1)*width),(y+1)*row+1);
  return {values:result,width:row,height:col};
}
