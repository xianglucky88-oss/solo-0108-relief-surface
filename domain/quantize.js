import {prepare,evaluate} from './compare.js';

const MAX_CANDIDATES=500, MAX_ITERATIONS=2000000, ANGLE_EPSILON=1e-4;

function fail(reason,message,detail){return {ok:false,reason,message,...detail};}

// 组合枚举：levels 下标的字典序组合。
function* combos(m,s){
  if(s<0||s>m)return;
  if(s===0){yield [];return;}
  const index=Array.from({length:s},(_,k)=>k);
  while(true){
    yield index;
    let p=s-1;
    while(p>=0&&index[p]===m-s+p)p--;
    if(p<0)return;
    index[p]++;
    for(let q=p+1;q<s;q++)index[q]=index[q-1]+1;
  }
}

// 量化求解：从工单代表高中选公用码表。先取码数最少，再取最大实料角差最小，再取绝对高差之和最小。
export function quantize(heights,mask,w,h,order){
  const n=w*h, {levels,maxCodes,heightTolerance,angleTolerance,gauges,spacing}=order;
  const exact=new Map();
  for(const [x,y] of gauges){
    if(x>=w||y>=h)throw new Error('量具点超出图幅。');
    const i=y*w+x;
    if(mask[i]){
      if(!levels.includes(heights[i]))return fail('gauge',`量具点 (${x}, ${y}) 的原高 ${heights[i]} 不在代表高中，无法精确。`,{point:[x,y],height:heights[i]});
      exact.set(i,heights[i]);
    }
  }
  // 逐格可行区间：普通实料格 [原高±容差]，量具格退化为精确点。
  const lo=new Float64Array(n), hi=new Float64Array(n), intervals=new Map();
  for(let i=0;i<n;i++){
    if(!mask[i])continue;
    const a=exact.has(i)?exact.get(i):heights[i]-heightTolerance, b=exact.has(i)?exact.get(i):heights[i]+heightTolerance;
    lo[i]=a;hi[i]=b;
    const key=`${a},${b}`;
    if(!intervals.has(key))intervals.set(key,{a,b,cell:i});
  }
  const ranges=[...intervals.values()];
  const firstIn=(sorted,a,b)=>{let p=0,q=sorted.length;while(p<q){const m=(p+q)>>1;if(sorted[m]<a)p=m+1;else q=m;}return p<sorted.length&&sorted[p]<=b?sorted[p]:null;};
  for(const {a,b,cell} of ranges)
    if(firstIn(levels,a,b)===null)return fail('level',`格 (${cell%w}, ${Math.floor(cell/w)}) 原高 ${heights[cell]} 的容差区间内没有可用代表高。`,{point:[cell%w,Math.floor(cell/w)],height:heights[cell]});
  // 区间刺点贪心：最少的代表高点数覆盖全部区间，即码数下限。
  const sorted=ranges.map(({a,b})=>[a,b]).sort((p,q)=>p[1]-q[1]||p[0]-q[0]);
  const greedy=[];
  let last=-Infinity;
  for(const [a,b] of sorted){
    if(last>=a)continue;
    let pick=null;
    for(let k=levels.length-1;k>=0;k--)if(levels[k]<=b){pick=levels[k];break;}
    greedy.push(pick);last=pick;
  }
  const minimum=greedy.length;
  if(minimum>maxCodes)return fail('budget',`至少需 ${minimum} 个实料码，工单上限为 ${maxCodes}。`,{needed:minimum,allowed:maxCodes});
  const context=prepare(heights,mask,w,h,spacing);
  const hits=combo=>ranges.every(({a,b})=>firstIn(combo,a,b)!==null);
  // 码表选定后，每格取码表中最近的可行代表高；未用到的码不计入码数。
  const assess=combo=>{
    const decoded=new Float64Array(n), used=new Set();
    for(let i=0;i<n;i++){
      if(!mask[i])continue;
      let best=combo[0],distance=Math.abs(combo[0]-heights[i]);
      for(let k=1;k<combo.length;k++){const d=Math.abs(combo[k]-heights[i]);if(d<distance){distance=d;best=combo[k];}}
      decoded[i]=best;used.add(best);
    }
    return {levels:[...used].sort((a,b)=>a-b),decoded,ev:evaluate(context,decoded)};
  };
  let best=null,evaluated=0,capped=false,minAngle=Infinity,iterations=0;
  const seen=new Set();
  const better=(a,b)=>a.levels.length<b.levels.length
    ||a.levels.length===b.levels.length&&(a.ev.maxAngle<b.ev.maxAngle
    ||a.ev.maxAngle===b.ev.maxAngle&&a.ev.sumError<b.ev.sumError);
  const consider=combo=>{
    if(capped||!hits(combo))return;
    if(evaluated>=MAX_CANDIDATES){capped=true;return;}
    evaluated++;
    const result=assess(combo);
    if(result.ev.maxAngle<minAngle)minAngle=result.ev.maxAngle;
    if(result.ev.maxAngle>angleTolerance+ANGLE_EPSILON)return;
    const key=result.levels.join(',');
    if(seen.has(key))return;
    seen.add(key);
    if(!best||better(result,best))best=result;
  };
  for(let size=minimum;size<=maxCodes&&!capped;size++){
    if(size===minimum)consider(greedy);
    for(const index of combos(levels.length,size)){
      if(++iterations>MAX_ITERATIONS){capped=true;break;}
      consider(index.map(i=>levels[i]));
      if(capped)break;
    }
    if(best&&best.levels.length<=size)break;
  }
  if(!best)return fail('angle',`在 ${maxCodes} 码以内最小实料角差 ${minAngle.toFixed(4)}° 仍超出容差 ${angleTolerance}°${capped?'（候选评估已达上限）':''}。`,{maxAngle:minAngle,tolerance:angleTolerance,capped});
  // 交件：0 码保留给孔及图外（不计实料码数），实料码按代表高升序。
  const codebook=[0,...best.levels.filter(level=>level!==0)], codeOf=new Map(codebook.map((level,code)=>[level,code]));
  const codes=new Uint16Array(n);
  for(let i=0;i<n;i++)if(mask[i])codes[i]=codeOf.get(best.decoded[i]);
  return {ok:true,codes,codebook,used:best.levels.length,maxAngle:best.ev.maxAngle,sumError:best.ev.sumError,maxError:best.ev.maxError,worst:best.ev.worstXY,candidates:evaluated,exhaustive:!capped};
}
