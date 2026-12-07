export function report(result){
  let max=0,min=Infinity,covered=0;
  for(let i=0;i<result.mask.length;i++)if(result.mask[i]){covered++;min=Math.min(min,result.heights[i]);max=Math.max(max,result.heights[i]);}
  return {format:'relief-surface/1',dimensions:[result.width,result.height],config:result.config,
    coverage:covered,range:covered?[min,max]:[0,0],axes:['+X 右','+Y 上','+Z 朝外'],heightEncoding:'255 表示选定厚度'};
}

export function reportDocument(document){
  let max=0,min=Infinity,covered=0;
  for(const key of document.allKeys()){
    const tile=document.ensureTile(key);
    for(let i=0;i<tile.mask.length;i++){
      if(tile.mask[i]){
        covered++;
        min=Math.min(min,tile.heights[i]);
        max=Math.max(max,tile.heights[i]);
      }
    }
  }
  return {
    format:'relief-surface/1',
    dimensions:[document.width,document.height],
    config:{...document.config},
    coverage:covered,
    range:covered?[min,max]:[0,0],
    axes:['+X 右','+Y 上','+Z 朝外'],
    heightEncoding:'255 表示选定厚度',
  };
}
