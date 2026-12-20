// Helpers for emitting the existing AISEP-RDL draft language. No runtime logic.
import {splitInputClauses} from '../requirements/space/drafting/draft-schema.mjs';
export function requireShape(ok,why='unsupported process') {if(!ok)throw new Error(why);}
export const label=s=>{requireShape(typeof s==='string'&&s.trim().length>0&&s.length<=48&&!/[\n\r\0]/.test(s),'process label');return s.trim();};
export function exampleText(value,zh){
  const text=typeof value==='string'?value.trim():'';
  return Array.from(text.replaceAll('\0','')).slice(0,180).join('') || (zh?'示例内容':'Example');
}
export const int=value=>({literal:{type:'integer',unit:'1',value}});
export const str=value=>({literal:{type:'text',value}});
const no={literal:{type:'bool',value:false}};
export const col=(id,name,type='text')=>({id,name,type,...(type==='integer'?{unit:'1'}:{})});
export const table=(id,name,columns)=>({id,name,type:'list',element:{fields:columns},default:[]});
export const fields=(op,columns)=>columns.map(f=>({...f,id:`${op}.${f.id}`}));
export const input=(op,key)=>({input:`${op}.${key}`});
export const compare=(op,left,right)=>({compare:[op,left,right]});
export const match=(field,keys)=>({from:{field},key:keys});
export const unique=(field,keys)=>{
  const terms=Object.entries(keys).map(([fieldId,v])=>compare('eq',{get:{record:{var:'item'},fieldId}},v));
  return compare('eq',{count:{filter:{from:{field},as:'item',where:terms.length===1?terms[0]:{and:terms}}}},int(1));
};
export const when=(check,then)=>({if:[check,then,no]});
export const read=(ref,fieldId)=>({readByKey:{...ref,fieldId}});
export const update=(ref,fields)=>({fieldId:ref.from.field,expr:{updateByKey:{...ref,fields}}});
export const insert=(fieldId,values)=>({fieldId,expr:{appendRecord:values}});
export const action=(op,name,entityId,role,columns,guard,effects,denied)=>({id:`action.process.${op}`,name:label(name),entityId,
  allowedRoles:[role],inputFields:fields(op,columns),guard,effects,...(denied?{notices:[{status:'denied',condition:null,message:denied}]}:{})});
export const query=(id,name,sourceFieldId,scope,allowedRoles,columns)=>({id,name,sourceFieldId,allowedRoles,orderByFieldId:columns[0],businessKey:{scope,columns}});
export function step(op,values,expect={status:'allowed'},suffix=''){
  return {id:`step.process.${op}${suffix}`,actionId:`action.process.${op}`,
    input:Object.fromEntries(Object.entries(values).map(([id,v])=>[`${op}.${id}`,v])),expect};
}
export function draftFor(text,plan,parts){
  return {schema:'aisep-rdl-space-draft/1',title:label(plan.title),domain:'process',inputText:text,
    sources:[{id:'source.user.1',kind:'user_stated',text}],
    clauses:splitInputClauses(text).map(({text})=>({text,kind:'behavior',targetStage:'behavior'})),holes:[],...parts};
}
export const ground=(text,phrase)=>text.toLowerCase().includes(label(phrase).toLowerCase());

// Corroborate field lists named by the user, independently of the model's
// example values. A shorter list changes the workflow, so use full analysis.
export function requireNamedFields(text,fields){
  const normalized=value=>String(value).normalize('NFKC').toLowerCase().replace(/\s/g,'');
  const aliases=[/用途|事由|目的|purpose|justification/iu,/金额|钱数|amount/iu,/日期|date/iu,/份数|印量|copies/iu,/原因|理由|reason/iu];
  function covered(part){
    const key=normalized(part);
    return fields.some(f=>{
      const name=normalized(f.name);
      return name&&((name.includes(key)||key.includes(name))||aliases.some(r=>r.test(key)&&r.test(name)));
    });
  }
  const lists=[];
  for(const match of text.matchAll(/(?:填写|填入|录入|填)([^，。；;！\n]{2,80})/gu)){
    const value=match[1].split(/后(?:再|才|可|能|提交|发起)|提交|发起|就能|并(?:提交|发起|选择)|即可/u)[0];
    if(/[、和与及]/u.test(value))lists.push(value.split(/、|以及|和|与|及/u));
  }
  for(const match of text.matchAll(/\b(?:enter|fill in|submit|provide|record)\s+([^.;\n]{2,85})/giu)){
    if(/\band\b/iu.test(match[1])&&!/\b(?:can|must|then|approve|reject|review|before|after)\b/iu.test(match[1]))
      lists.push(match[1].split(/,|\band\b/iu).map(v=>v.trim().replace(/^(?:a|an|the)\s+/iu,'')));
  }
  for(const list of lists){
    const explicit=list.map(v=>v.trim()).filter(Boolean);
    if(explicit.length<2||explicit.some(s=>s.length>22))continue;
    requireShape(explicit.length<=fields.length && explicit.every(covered),'declared fields omitted');
  }
}
