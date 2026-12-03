export function normal(v){const n=Math.hypot(...v);return v.map(value=>value/n);}
export function dot(a,b){return a[0]*b[0]+a[1]*b[1]+a[2]*b[2];}
