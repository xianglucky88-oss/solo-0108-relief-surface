export function motif(x,y){
  const r=Math.hypot(x,y),angle=Math.atan2(y,x);
  const shell=0.71+0.085*Math.cos(6*angle);
  const holes=Math.hypot(x-0.31,y)<0.11||Math.hypot(x+0.31,y)<0.11||Math.hypot(x,y)<0.19;
  return r<shell&&!holes;
}
