// JSON.parse keeps the last duplicate key. Compare object sizes with the original structural colons.
export function parseUnique(text) {
  let keys=0;
  const parsed=JSON.parse(text,(_,value)=>{
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) keys+=Object.keys(value).length;
    return value;
  });
  const syntax=text.replace(/"(?:[^"\\]|\\.)*"/gu,'');
  if ((syntax.match(/:/gu)?.length ?? 0)!==keys) throw new TypeError('Duplicate JSON key');
  return parsed;
}
