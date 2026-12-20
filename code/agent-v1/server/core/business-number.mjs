// Explicit user-facing key. Never match the generated id or the collection counter.
export const wantsUniqueNumber=text=>/(?:编号|单号|编码)\s*(?:必须|需|要|应|保持|全局)?\s*(?:唯一|不能重复|不得重复|不可重复)|唯一的?(?:编号|单号|编码)|\b(?:unique (?:[\w-]+ )?(?:number|code)|(?:number|code) (?:must be |is )?unique)\b/iu.test(text);
export function numberBinding(text,fields){
  if(!wantsUniqueNumber(text))return null;
  const matches=fields.filter(f=>/(?:编号|单号|编码|\b(?:number|code))$/iu.test(f.label));
  if(matches.length!==1||!matches[0].required||!['integer','text'].includes(matches[0].kind)||
     /(?:各自|范围内|同一|按.{1,8}分别|每个|每家|每月|每天|联合|组合|不要求|无需|不用|\b(?:within|per|combined|not unique)\b)/iu.test(text))throw Error('Unresolved business key or scope');
  return matches[0].id;
}
export function numberGuard(source,op,id,exclude=null){
  const equal=key=>({compare:['eq',{get:{record:{var:'existing'},fieldId:key}},{input:`${op}.${key}`}]});
  const where=exclude?{and:[equal(id),{not:equal(exclude)}]}:equal(id);
  return {not:{some:{from:{field:source},as:'existing',where}}};
}
