export function report(result){
  let max=0,min=Infinity,covered=0;
  for(let i=0;i<result.mask.length;i++)if(result.mask[i]){covered++;min=Math.min(min,result.heights[i]);max=Math.max(max,result.heights[i]);}
  return {format:'relief-surface/1',dimensions:[result.width,result.height],config:result.config,
    coverage:covered,range:covered?[min,max]:[0,0],axes:['+X 右','+Y 上','+Z 朝外'],heightEncoding:'255 表示选定厚度'};
}
