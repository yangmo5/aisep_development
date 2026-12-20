// A calculation is a bounded tree of field references, never source code.
// Monetary leaves and results are always expressed in integer minor units.
export function calculatedValue(expression, values) {
  if(typeof expression==='string') {
    const value=values[expression];
    if(!Number.isSafeInteger(value))throw new RangeError('Missing or invalid operand');
    return value;
  }
  const [op,a,b]=expression;
  const left=calculatedValue(a,values),right=calculatedValue(b,values);
  const result=op==='+'?left+right:op==='-'?left-right:op==='*'?left*right:NaN;
  if(!Number.isSafeInteger(result))throw new RangeError('Result out of range');
  return result;
}

export function calculationText(expression, name, parent='', right=false) {
  if(typeof expression==='string')return name(expression);
  const [op,a,b]=expression;
  const value=`${calculationText(a,name,op)} ${op==='*'?'×':op} ${calculationText(b,name,op,true)}`;
  return op!=='*' && (parent==='*'||(right&&parent==='-')) ? `(${value})` : value;
}
