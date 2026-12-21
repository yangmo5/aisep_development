import { isDeepStrictEqual } from 'node:util';
import { join } from 'node:path';
import { copyFileSync, writeFileSync } from 'node:fs';
import { openKernel } from '../runtime/runtime.mjs';
import { rowHashes } from '../row-hashes.mjs';

const compare = (expected,actual) => ({expected,actual,passed:isDeepStrictEqual(expected,actual)});
const byId = (a,b) => a.id-b.id;
const lookup = (saved,key) => {
  if (!saved.has(key)) throw new Error(`Unknown record ${key}`);
  return saved.get(key);
};

// The caller scopes queries to one entity. Overlapping projections may add fields, never erase or contradict them.
export function unionReads(queries, results, outside=false) {
  const rows=new Map();
  let allowed=false;
  for (const [i,result] of results.entries()) {
    if (result.status==='denied' && result.code==='ROLE') continue;
    if (result.status!=='ok') return result;
    allowed=true;
    for (const row of result.rows) {
      const value=rows.get(row._id) ?? {id:row._id};
      for (const [term,field] of Object.entries(queries[i].fields)) {
        if (Object.hasOwn(value,term) && value[term]!==row[field]) return {status:'error',code:'CONFLICTING_READ'};
        Object.defineProperty(value,term,{value:row[field],enumerable:true,configurable:true});
      }
      rows.set(row._id,value);
    }
  }
  if (!allowed && !outside) return results[0] ?? {status:'error',code:'NO_QUERY'};
  return {status:'ok',rows:[...rows.values()].sort(byId)};
}

function translate(binding,entity,field,value) {
  const words=binding.enums?.[entity]?.[field];
  return typeof value==='string' && words && Object.hasOwn(words,value) ? words[value] : value;
}
export function commandInput(binding,step,saved) {
  const {entity,inputs,target}=binding.actions[step.do];
  const input=Object.fromEntries(Object.entries(step.input ?? {}).map(([name,value])=>{
    if (!Object.hasOwn(inputs,name)) throw new Error(`Unbound input ${name}`);
    const field=inputs[name];
    return [field,translate(binding,entity,field,value)];
  }));
  if (step.target) {
    const row=lookup(saved,step.target);
    if (!target || entity!==row.entity) throw new Error('Wrong target entity');
    input[target]=row.id;
  }
  return input;
}

function command({kernel,filename,binding,saved},step) {
  const action=binding.actions[step.do];
  const input=commandInput(binding,step,saved);
  const before=step.reject && rowHashes(filename);
  const actual=kernel.command(action.id,binding.actors[step.by],input);
  if (step.reject) {
    const unchanged=isDeepStrictEqual(before,rowHashes(filename));
    const allowed=step.codes ?? ['GUARD','INVARIANT','ENSURES','ROLE','TARGET','TYPE'];
    const rejected=allowed.includes(actual.code) && actual.status===(actual.code==='TYPE'?'invalid':'denied');
    return {actual,unchanged,passed:rejected && unchanged};
  }
  const {entity}=action;
  const passed=actual.status==='ok' && Number.isSafeInteger(actual.id) && actual.id>0 &&
    (step.target ? actual.id===input[action.target] : ![...saved.values()].some(r=>r.entity===entity && r.id===actual.id));
  if (passed && step.save) {
    if (saved.has(step.save)) throw new Error('Duplicate record alias');
    saved.set(step.save,{id:actual.id,entity,input:step.input ?? {}});
  }
  return {actual,passed};
}

export function checkOperation(context, step) {
  if (step.do) return command(context,step);
  const {kernel,binding,saved}=context;
  const record=step.detail ?? step.read;
  const target=record && lookup(saved,record);
  const noun=step.count ?? step.sum?.of ?? step.list;
  const entity=target?.entity ?? binding.entities[noun];
  const queries=binding.queries.filter(q=>q.entity===entity);
  if (!queries.length) throw new Error('Missing read binding');
  const actor=binding.actors[step.by];
  const results=queries.map(q=>kernel.query(q.id,actor,{}, {id:target?.id}));
  const result=unionReads(queries,results,binding.outside.includes(step.by));
  if (result.status!=='ok') return {passed:false,actual:result};
  const {rows}=result;
  if (step.count) return compare(step.value,rows.length);
  if (step.sum) {
    const values=rows.map(row=>row[step.sum.field]);
    if (!values.every(Number.isSafeInteger)) return {passed:false,expected:step.value,actual:values};
    const total=values.reduce((sum,n)=>sum+BigInt(n),0n);
    return compare(step.value,Number.isSafeInteger(Number(total)) ? Number(total) : String(total));
  }
  const keys=step.expect ?? (step.read || step.visible ? [record] : []);
  const expected=keys.map(key=>{
    const row=lookup(saved,key);
    if (row.entity!==entity) throw new Error('Wrong record entity');
    const fields=step.fields ?? Object.fromEntries(binding.compare.map(name=>[name,row.input[name]]));
    const projection=Object.fromEntries(queries.flatMap(q=>Object.entries(q.fields)));
    return {id:row.id,...Object.fromEntries(Object.entries(fields).map(([name,value])=>
      [name,translate(binding,entity,projection[name],value)]))};
  }).sort(byId);
  const fields=step.fields ? Object.keys(step.fields) : binding.compare;
  const actual=rows.map(row=>({id:row.id,...Object.fromEntries(fields.map(k=>[k,row[k]]))}));
  return compare(expected,actual);
}

// Copy the exact pre-command state for an automatically derived desktop task, including any prior changes.
export function beforeStep(context, filename, step, now) {
  if (context.level.checks[context.level.browser?.index]!==step) return;
  context.trial=join(context.dir,'before-entry.sqlite');
  copyFileSync(filename,context.trial);
  context.browserNow=now;
}

export function verify(context) {
  const {dir,level,contract,externDir,binding,saved=new Map()}=context;
  const filename=join(dir,'checks.sqlite');
  const open=()=>openKernel(contract,{filename,externDir,now:context.now});
  let kernel=open();
  try {
    const results=level.checks.map(step=>{
      try {
        if (step.reopen || step.clock) {
          kernel.close();
          if (step.clock) context.now=step.clock;
          kernel=open();
          return {step,passed:true};
        }
        beforeStep(context,filename,step,context.now);
        return {step,...checkOperation({kernel,filename,binding,saved},step)};
      } catch (error) { return {step,passed:false,error:String(error)}; }
    });
    writeFileSync(join(dir,'checks.json'),JSON.stringify(results,null,2)+'\n');
    return {passed:results.filter(r=>r.passed).length,total:results.length};
  } finally { kernel.close(); }
}
