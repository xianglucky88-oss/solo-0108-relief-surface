export function normal(v){const n=Math.hypot(...v);return v.map(value=>value/n);}
export function dot(a,b){return a[0]*b[0]+a[1]*b[1]+a[2]*b[2];}
export function angle(a,b){return Math.acos(Math.max(-1,Math.min(1,dot(a,b))))*180/Math.PI;}
