// Supplemental check for the generated V3 scaffold's synchronous input adapter.
// Mutations are not user-reviewed scenarios. Only inputs admitted by the exact
// model are compared, in a separate process, before engineering verification.
import {spawnSync} from 'node:child_process';
import {directTextLimits} from '../requirements/text-limits.mjs';
import {executeRequirementAction} from '../requirements/simulator.mjs';

const maxCases = 64, maxLength = 4096, maxBytes = 1024*1024;
const probe = `
  import fs from 'node:fs';
  import {validateOperationInput} from './lib/validation.mjs';
  const plain = value => value !== null && typeof value==='object' && !Array.isArray(value);
  const results = JSON.parse(fs.readFileSync(0,'utf8')).map(({actionId,field,input})=>{
    const expected=input[field];
    try {
      const result=validateOperationInput(actionId,input);
      if (!plain(result) || result.ok===false || typeof result.then==='function') return 'rejected';
      const value=result.ok===true ? (plain(result.value)?result.value:input) : result;
      return Object.hasOwn(value,field) && value[field]===expected ? 'accepted' : 'changed';
    } catch {return 'rejected';}
  });
  process.stdout.write(JSON.stringify(results));
`;

function runAdapter(packageDirectory,cases) {
  const child=spawnSync(process.execPath,['--permission','--allow-fs-read='+packageDirectory,'--input-type=module','-e',probe],{
    cwd:packageDirectory,env:{},input:JSON.stringify(cases),encoding:'utf8',timeout:5000,windowsHide:true,maxBuffer:65536});
  if (child.error || child.status!==0) return [];
  try {
    const results=JSON.parse(child.stdout);
    if (Array.isArray(results) && results.length===cases.length && results.every(x=>['accepted','changed','rejected'].includes(x))) return results;
  } catch { /* An unreadable response is never a pass. */ }
  return [];
}

export function checkTextAdapter({model,actions=model.actions,scenarios,packageDirectory}) {
  const bounded=new Map();
  for (const action of actions) {
    const fields=Object.entries(directTextLimits(action)).filter(([,limits])=>limits.max!==undefined);
    if (fields.length) bounded.set(action.id,{action,fields});
  }
  if (!bounded.size) return null;
  const rows=[],cases=[],uncovered=[];
  let bytes=0;
  // Use only the first declared positive example for each command. Walk the
  // declared expected state so an implementation cannot supply its own oracle.
  for (const scenario of scenarios) {
    if (!bounded.size) break;
    const state=structuredClone(scenario.initialWorld);
    for (const step of scenario.steps) {
      if (step.kind!=='command' || step.expect?.status!=='allowed') continue;
      const match=bounded.get(step.actionId);
      if (match) {
        const {action,fields}=match;
        bounded.delete(action.id);
        for (const [field,{min=0,max}] of fields) {
          const entry={actionId:action.id,field,scenarioId:scenario.id,stepId:step.id};
          if (max<1 || min>max || max>maxLength || cases.length+4>maxCases) {
            uncovered.push({...entry,reason:'outside_probe_range'}); continue;
          }
          const upper='A'.repeat(max);
          for (const [sample,text] of [['minimum','A'.repeat(min)],['maximum',upper],['padded',` ${upper} `],['astral',`🚲${upper.slice(1)}`]]) {
            const input={...step.input,[field]:text};
            const options={entityId:action.entityId,actionId:action.id,state,input,actorRoles:step.actorRoles??[],
              ...(step.actorId?{actor:{id:step.actorId}}:{})};
            const size=Buffer.byteLength(JSON.stringify(input));
            if (bytes+size>maxBytes) {uncovered.push({...entry,sample,reason:'input_budget'});continue;}
            const outcome=executeRequirementAction(model,options);
            if (outcome.status!=='allowed') {uncovered.push({...entry,sample,reason:'not_admitted_by_specification'});continue;}
            rows.push({...entry,sample}); cases.push({actionId:action.id,field,input}); bytes+=size;
          }
        }
      }
      Object.assign(state,step.expect.state??{});
    }
  }
  for (const [actionId,{fields}] of bounded) for (const [field] of fields) uncovered.push({actionId,field,reason:'no_positive_example'});
  const results=cases.length?runAdapter(packageDirectory,cases):[];
  for (const [i,row] of rows.entries()) {
    row.result=results[i]??'unavailable';
    row.ok=row.result==='accepted';
  }
  return {schema:'aisep-adapter-text-check/1',rows,passed:rows.filter(row=>row.ok).length,uncovered};
}
