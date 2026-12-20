import {inputUnits,sheetValues} from '../requirements/space/worksheet.mjs';
import {requireShape} from './process-kit.mjs';

// Preserve the comparison direction when a literal is on the left. Only
// single-variable comparisons with a representable input value qualify.
function boundary(condition){
 const trimmed=condition.trim();
 const match=/^([A-Za-z][A-Za-z0-9_]*)\s*([<>]=?)\s*(-?\d+(?:\.\d+)?)$/u.exec(trimmed);
 const reversed=/^(-?\d+(?:\.\d+)?)\s*([<>]=?)\s*([A-Za-z][A-Za-z0-9_]*)$/u.exec(trimmed);
 if(!match&&!reversed)return null;
 const [,key,op,value]=match??[null,reversed[3],({'<':'>','>':'<','<=':'>=','>=':'<='})[reversed[2]],reversed[1]];
 return inputUnits(value)===null?null:{key,op,value};
}
// checks are assertions. Some model answers instead repeat the exact rejection
// side of a field bound. Keep the bound and record the conflict. No other
// comparison (especially a relation between two quantities) is changed.
function duplicatesRejection(plan,condition){
 const b=boundary(condition);if(!b||b.op.length!==1)return false;
 const field=plan.inputs.find(f=>f.key===b.key),bound=field?.[b.op==='<'?'min':'max'];
 return bound!==undefined&&inputUnits(b.value)===inputUnits(bound);
}
export function boundedInputs(plan){
 const inputs=plan.inputs.map(f=>({...f}));
 for(const check of plan.checks){
   const b=boundary(check.condition);if(!b||b.op.length!==2)continue;
   const field=inputs.find(f=>f.key===b.key);if(!field)continue;
   const side=b.op==='>='?'min':'max';
   const value=Number(b.value);
   if(field[side]===undefined||(side==='min'?value>Number(field.min):value<Number(field.max)))field[side]=value;
   // A new assertion pinning a formerly editable field to one endpoint is
   // ambiguous. Do not guess the opposite direction or offer a frozen slider.
   if(Number(field.min)===Number(field.max)){
     const original=plan.inputs.find(item=>item.key===field.key);
     requireShape(Number(original.min)===Number(original.max),'Ambiguous fixed field');
   }
 }
 return inputs;
}
function numeric(value){
 const text=String(value);requireShape(typeof value==='string'||typeof value==='number');
 requireShape(/^-?\d+(?:\.\d+)?$/u.test(text));return text.includes('.')?text.replace(/0+$/u,'').replace(/\.$/u,''):text;
}
function verifyExample(plan,example,sample){
 const {inputs,outputs}=example;
 requireShape(inputs&&outputs&&Object.keys(inputs).length===plan.inputs.length&&Object.keys(outputs).length>0);
 const row={...sample,...Object.fromEntries(plan.inputs.map(f=>[f.key,inputUnits(inputs[f.key])]))};
 if(plan.rateSchedule||example.day!==undefined){
   requireShape(plan.journal&&typeof example.day==='string'&&/^\d{4}-\d{2}-\d{2}$/u.test(example.day));
   row.day=Date.parse(example.day+'T00:00Z')/86400000;
   requireShape(Number.isInteger(row.day)&&row.day>=-719162&&new Date(row.day*86400000).toISOString().slice(0,10)===example.day);
 }
 const {text}=sheetValues(plan,row);
 for(const [key,value] of Object.entries(outputs))requireShape(Object.hasOwn(text,key)&&numeric(text[key])===numeric(value),'Calculation disagrees with example');
 return row;
}
function* candidates(plan){
 const n=plan.inputs.length;
 yield (f,i)=>f.initial??1;
 for(const scale of [2,10,100])yield (f,i)=>scale*(n-i);
 for(const scale of [1,2,10])yield (f,i)=>scale*(i+1);
 yield f=>f.max??100;
 yield f=>f.min??0;
 yield f=>(Number(f.min??0)+Number(f.max??100))/2;
 // Values mentioned in the conditions help reach narrow non-default ranges.
 const values=new Set(plan.checks.flatMap(c=>c.condition.match(/-?\d+(?:\.\d+)?/gu)??[]));
 for(const term of [...values].slice(0,16))for(const delta of [0,1,-1])yield ()=>Number(term)+delta;
}
export function checkCalculation(plan,sample,examples=[]){
 const normalized=[];requireShape(Array.isArray(examples)&&examples.length<=8);
 plan.checks=plan.checks.filter(({condition})=>{
   if(!duplicatesRejection(plan,condition))return true;
   normalized.push({condition,reason:'duplicate-field-rejection'});return false;
 });
 const rows=examples.map(e=>verifyExample(plan,e,sample));
 if(rows.length)Object.assign(sample,rows[0]);
 else{
   let found=false;
   for(const pick of candidates(plan)){
     for(const [i,f] of plan.inputs.entries()){
       const x=pick(f,i),value=Math.max(f.min??-Infinity,Math.min(f.max??Infinity,f.whole?Math.round(x):x));
       sample[f.key]=inputUnits(value);
     }
     try{sheetValues(plan,sample);found=true;break;}catch{ /* try another input */ }
   }
   requireShape(found,'No executable calculation example');
 }
 return {verified:true,normalized,examples:rows.length};
}

// An expected result must be supplied independently of the candidate formula.
export function checkAmountExample(plan,{input,output,expected}={}){
 const unknown={status:'unmeasured'};
 try{
   if(!plan?.outputs?.some(o=>o.key===output)||plan.rateSchedule||!input||Object.keys(input).length!==plan.inputs.length)return unknown;
   const row={};
   for(const f of plan.inputs){
     if(!Object.hasOwn(input,f.key)||(row[f.key]=inputUnits(input[f.key]))===null)return unknown;
   }
   const value=numeric(expected),actual=sheetValues(plan,row).text[output];
   return {status:numeric(actual)===value?'passed':'failed',actual,expected:String(expected),input,output};
 }catch{return unknown;}
}
// Read literal labelled examples, never infer a result from the formula being
// tested. An unknown label, omitted argument or ambiguous unit stays unmeasured.
const canonicalUnit=s=>String(s??'').trim().toLowerCase().replace(/^(?:元|人民币|rmb|￥|¥|yuan)$/u,'cny').replace(/^(?:\$|dollars?)$/u,'usd');
function literalField(field,chunk){
 const label=field.label.trim().replace(/[（(]([^()（）]+)[）)]$/u,(s,u)=>canonicalUnit(u)===canonicalUnit(field.unit)?'':s);
 const names=[label,label.replace(/金额$| amount$/iu,'')].filter(Boolean);
 for(const name of names){
   if(!chunk.toLowerCase().startsWith(name.toLowerCase()))continue;
   const m=/^\s*[:：=]?\s*([¥￥$]?)\s*(-?\d+(?:\.\d+)?)\s*([^\d\s。.，,；;]*)$/u.exec(chunk.slice(name.length));
   if(m&&!(m[1]&&m[3])&&canonicalUnit(m[1]||m[3])===canonicalUnit(field.unit))return m[2];
 }
}
function literalBinding(fields,chunk){
 const matches=fields.map(f=>({key:f.key,value:literalField(f,chunk.trim())})).filter(m=>m.value!==undefined);
 return matches.length===1?matches[0]:null;
}
export function checkStatedAmounts(plan,text,source){
 const results=[];
 for(const sentence of String(text).split(/[。；;\n！？!?]|\.(?=\s|$)/u)){
   let pair=sentence.split(/\s*(?:→|->|=>)\s*/u);
   const implicit=pair.length===1;
   if(implicit&&plan.inputs.length===1)pair=sentence.split(/\s*[,，]\s*/u);
   if(pair.length!==2||!pair.every(s=>/\d/u.test(s)))continue;
   let [lhs,rhs]=pair;
   if(/(?:原先|原来|之前|此前|修改前|过去|previously|before the change|used to)/iu.test(lhs))continue;
   lhs=lhs.split(/[（(]|[：:](?!\s*[¥￥$]?\s*-?\d)|例如|比如|改为|改成|such as|for example/iu).at(-1).trim();
   rhs=rhs.split(/[）)，,]/u)[0].trim();
   const quote=lhs+' → '+rhs;
   const args=lhs.split(/[,，、+]/u).map(s=>literalBinding(plan.inputs,s));
   const result=literalBinding(plan.outputs,rhs);
   if(implicit&&(!result||!args[0]))continue;
   const check=result&&args.length===plan.inputs.length&&args.every(Boolean)?checkAmountExample(plan,{
     input:Object.fromEntries(args.map(f=>[f.key,f.value])),output:result.key,expected:result.value,
   }):{status:'unmeasured'};
   results.push({...check,quote,source});
 }
 return results;
}
