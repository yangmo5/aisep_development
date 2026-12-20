import {activityBusinessText,measureConstraints} from '../../core/activity-constraints.mjs';

// The native integer column is in the smallest declared unit. Never round a
// supplied value, coerce a blank to zero, or add floating point display values.
export function amountUnits(value,precision=0) {
  if(!Number.isInteger(precision)||precision<0||precision>6||!['number','string'].includes(typeof value))return null;
  const parts=/^([+-]?)(\d+)(?:\.(\d+))?$/.exec(String(value).trim());
  if(!parts)return null;
  const [,sign,whole,fraction='']=parts;
  if(fraction.length>precision)return null;
  const units=Number(sign+whole+fraction.padEnd(precision,'0'));
  if(!Number.isSafeInteger(units))return null;
  // A number returned by the trial must round-trip at the declared precision.
  const number=units/10**precision;
  if(Number(number.toFixed(precision).replace('.',''))!==units)return null;
  return units===0?0:units;
}
export const amountColumn=m=>m.precision?'amountMinor':'amount';

// Fixed bindings for a one-person daily measure and/or an in-page interval.
// The projection never grants permissions. Both draft and compiled space must
// refer to real typed controls, a declared query and the corresponding state.
const keys=(v,names)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===names.length&&names.every(k=>Object.hasOwn(v,k));
const text=(s,n=80)=>typeof s==='string' && !!s.trim() && s.length<=n && !/[\u0000-\u001f]/u.test(s);
const pair=(v,n)=>keys(v,['zh','en'])&&text(v.zh,n)&&text(v.en,n);
const positive=(n,max=1000000000)=>Number.isSafeInteger(n)&&n>0&&n<=max;
const typed=(list,id,type)=>Array.isArray(list)&&list.some(f=>f?.id===id&&(f.type??f.valueType?.kind)===type);
export function validActivity(plan,model) {
  if(!keys(plan,['title','measure','reminder','basis','excluded']) || !pair(plan.title,64) || !Array.isArray(plan.excluded) ||
    plan.excluded.length>16 || !plan.excluded.every(s=>text(s,100)) || !keys(plan.basis,['quick','goal','days','minutes','unit',...(plan.basis?.precision!==undefined?['precision']:[])]) ||
    !Object.values(plan.basis).every(v=>v===null||text(v)) || !Array.isArray(model?.actions) || !Array.isArray(model.entities))return false;
  const {measure:m,reminder:r}=plan;
  if(model.inputText && [m?.quote,m?.caption,r?.quote,...plan.excluded].some(t=>t&&!model.inputText.includes(t)))return false;
  if(!m&&!r)return false;
  const action=id=>model.actions.find(a=>a?.id===id);
  const fields=model.entities.flatMap(e=>Array.isArray(e?.fields)?e.fields:[]);
  if(m!==null){
    const legacy=m?.precision===undefined;
    if(!keys(m,['quote','kind','label','unit','quick','goal','days','aggregate',...(legacy?[]:['precision']),...(m?.caption!==undefined?['caption']:[])])||
      m.caption!==undefined&&!text(m.caption,24)||!text(m.quote,180)||!pair(m.label,36)||!pair(m.unit,16)||
      !(m.days===0||positive(m.days,31))||!legacy&&(!Number.isInteger(m.precision)||m.precision<0||m.precision>6))return false;
    const sum=m.aggregate==='daily-sum',meter=m.aggregate==='meter-delta';
    if(!legacy&&model.inputText){
      try {
        const {measure}=measureConstraints(activityBusinessText(model.inputText),m,{});
        if(measure.kind!==m.kind)return false;
      }catch{return false;}
    }
    if(sum){
      if(!['positive','count','signed'].includes(m.kind)||!positive(m.quick)||
        m.kind==='count'&&(m.quick!==1||m.precision>0)||!(m.goal===null||positive(m.goal)))return false;
    }else if(legacy||!meter&&m.aggregate!=='observations'||m.quick!==null||m.goal!==null||
      (meter?m.kind!=='nonnegative':!['signed','nonnegative'].includes(m.kind))||action('action.activity.quick')||action('action.activity.goal'))return false;
    const q=Array.isArray(model.queries)&&model.queries.find(q=>q?.id==='query.collection.list');
    const table=fields.find(f=>f?.id==='field.collection.rows');
    const columns=table?.element?.fields??table?.valueType?.elementType?.fields;
    const bindings=[[amountColumn(m),'integer'],['date','text']];
    if(meter)bindings.push(['device','text'],['minute','integer']);
    const controls=op=>bindings.every(([id,type])=>typed(action('action.collection.'+op)?.inputFields,`${op}.${id}`,type));
    if(!q||(q.sourceFieldId??q.source?.id)!==table?.id||!bindings.every(([id,type])=>typed(columns,id,type))||!controls('add'))return false;
    const edit=action('action.collection.edit');
    if(edit&&(!controls('edit')||!typed(edit.inputFields,'edit.rowId','integer')))return false;
    if(action('action.activity.quick') && (!typed(fields,'field.activity.quick','integer')||
       !typed(action('action.activity.quick')?.inputFields,'quick.value','integer')||m.kind==='count'))return false;
    if(m.goal&&(!typed(fields,'field.activity.goal','integer')||!typed(action('action.activity.goal')?.inputFields,'goal.value','integer')))return false;
  }
  if(r!==null){
    const input=action('action.activity.interval')?.inputFields;
    if(!keys(r,['quote','message','minutes','trigger','effect'])||!text(r.quote,180)||!pair(r.message,100)||!positive(r.minutes,1440)||
      r.trigger!=='interval'||r.effect!=='in-page'||!typed(input,'interval.minutes','integer')||!typed(input,'interval.enabled','bool')||
      !typed(fields,'field.activity.minutes','integer')||!typed(fields,'field.activity.enabled','bool'))return false;
  }
  return true;
}
