export function gradient(heights,w,h,x,y){
  const local=(x,y)=>x>=0&&y>=0&&x<w&&y<h?heights[y*w+x]:0;
  return [(local(x+1,y)-local(x-1,y))/2,(local(x,y+1)-local(x,y-1))/2];
}
