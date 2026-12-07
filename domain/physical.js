import {normal} from './vectors.js';
// 按旧相邻点约定（中心差分、孔及图外为零、切线空间 [-dx, dy, 1]）用物理格距重算法线。
export function physicalNormals(heights,w,h,sx,sy){
  const result=new Float64Array(w*h*3);
  const local=(x,y)=>x>=0&&y>=0&&x<w&&y<h?heights[y*w+x]:0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const dx=(local(x+1,y)-local(x-1,y))/(2*sx), dy=(local(x,y+1)-local(x,y-1))/(2*sy);
    result.set(normal([-dx || 0,dy || 0,1]),(y*w+x)*3);
  }
  return result;
}
