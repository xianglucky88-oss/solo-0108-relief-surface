export function alpha(image){return Uint8Array.from({length:image.width*image.height},(_,i)=>image.data[i*4+3]);}
