export function profile(value,shape){
  if(value<=0)return 0;
  if(value>=1)return 1;
  return shape==='soft' ? value*value*(3-2*value) : value;
}
