export function intersection(values,p,q){return (values[q]+q*q-values[p]-p*p)/(2*(q-p));}
export function envelope(values){
  const sites=[], starts=[];
  for(let q=0;q<values.length;q++){
    if(!Number.isFinite(values[q]))continue;
    let cut=-Infinity;
    while(sites.length){
      cut=intersection(values,sites.at(-1),q);
      if(cut>starts.at(-1))break;
      sites.pop();starts.pop();
    }
    sites.push(q);starts.push(sites.length===1?-Infinity:cut);
  }
  return {sites,starts};
}
