export function probe(result,x,y){
  const i=y*result.width+x;
  return {x,y,inside:Boolean(result.mask[i]),distance:result.distance[i],height:result.heights[i],normal:Array.from(result.normals.subarray(i*3,i*3+3))};
}
