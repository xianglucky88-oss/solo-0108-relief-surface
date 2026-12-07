// 同规格交件：只含每格 16 位整数码、覆盖、横纵毫米格距和公用码表，可独立解码。
export const FORMAT='relief-surface-height16/1';

export function encode(mask,result,w,h,order){
  return {format:FORMAT,dimensions:[w,h],spacing:[...order.spacing],codebook:[...result.codebook],
    coverage:Array.from(mask,value=>value?1:0),codes:Array.from(result.codes)};
}

export function decode(file){
  const bad=message=>{throw new Error(`交件不符规格：${message}`);};
  if(!file||typeof file!=='object'||file.format!==FORMAT)bad('不是 16 位高度面交件。');
  const [w,h]=file.dimensions||[];
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<2||h<2||w>384||h>384)bad('尺寸须为 2–384 的整数。');
  const spacing=file.spacing;
  if(!Array.isArray(spacing)||spacing.length!==2||spacing.some(v=>!Number.isFinite(v)||v<=0))bad('格距须为横纵两个正数毫米值。');
  const codebook=file.codebook;
  if(!Array.isArray(codebook)||!codebook.length||codebook.length>65536||codebook.some(v=>!Number.isFinite(v)))bad('码表须为 1–65536 个有限数值。');
  if(codebook[0]!==0)bad('码表首项须为 0（孔及图外为零）。');
  const coverage=file.coverage, codes=file.codes;
  if(!Array.isArray(coverage)||coverage.length!==w*h||coverage.some(v=>v!==0&&v!==1))bad('覆盖须为逐格 0/1。');
  if(!Array.isArray(codes)||codes.length!==w*h||codes.some(v=>!Number.isInteger(v)||v<0||v>65535))bad('每格须为 16 位整数码。');
  for(let i=0;i<w*h;i++){
    if(codes[i]>=codebook.length)bad(`格 (${i%w}, ${Math.floor(i/w)}) 的码超出码表。`);
    if(!coverage[i]&&codes[i]!==0)bad(`空格 (${i%w}, ${Math.floor(i/w)}) 须用 0 码。`);
  }
  const heights=Float64Array.from(codes,code=>codebook[code]);
  return {width:w,height:h,spacing:[...spacing],codebook:[...codebook],coverage:Uint8Array.from(coverage),codes:Uint16Array.from(codes),heights};
}
