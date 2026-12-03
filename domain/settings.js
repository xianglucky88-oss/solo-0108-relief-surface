export function preferences(value){
  const ranges={threshold:[1,255],width:[1,64],depth:[0.25,30]};
  for(const [field,[min,max]] of Object.entries(ranges)) if(!Number.isFinite(value[field])||value[field]<min||value[field]>max)throw new Error('浮雕参数超出支持范围。');
  if(!['soft','straight'].includes(value.shape)||!Number.isInteger(value.threshold)) throw new Error('请选择有效的透明门限和剖面。');
  return {...value};
}
