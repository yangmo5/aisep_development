// Only the host may supply registered browser checkers or a verified dispatch
// read back from the pinned attempt. The workspace never selects executable code.
import {canonicalHash} from '../requirements/identity.mjs';

const digest=value=>typeof value==='string' && /^[a-f0-9]{64}$/u.test(value);
const exclusive=new Map();
const pin=({id,sha256,environment,exclusiveResource})=>({id,sha256,environment,...(exclusiveResource?{exclusiveResource}:{})});
const matches=row=>digest(row?.observedHash) && row.expectedHash===row.observedHash && digest(row.evidenceHash);
const fileHash=files=>canonicalHash(files.map(({path,sha256})=>({path,sha256})));

export async function checkPresentationEffects({tasks,binding,files,checkers,busyResources,reject}){
  const rows=tasks.map(({id,effect})=>({taskId:id,effectId:effect.id,effectHash:canonicalHash(effect),
    basis:{family:'capability',sourceId:effect.sourceId,version:effect.version,
      reason:`Observe ${effect.kind} in ${effect.environment} with a registered independent checker.`},
    filesHash:fileHash(files),status:'pending',candidates:[],selected:null}));
  await Promise.all(tasks.map(async({effect,unresolved},i)=>{
    const row=rows[i];
    const candidates=checkers.filter(c=>typeof c?.run==='function' && typeof c.id==='string' && c.id && digest(c.sha256) &&
      c.environment===effect.environment && Array.isArray(c.kinds) && c.kinds.includes(effect.kind) &&
      checkers.filter(other=>other?.id===c.id).length===1);
    row.candidates=candidates.map(pin);
    const checker=candidates.find(c=>!c.exclusiveResource || !busyResources.includes(c.exclusiveResource));
    const block=(code,message)=>{row.status='blocked';reject(code,`${effect.id} (${effect.queryId}) ${message}`);};
    if(unresolved?.length)return block('EFFECT_UNRESOLVED','has an unanswered business question.');
    if(!candidates.length)return block('EFFECT_CHECK_REQUIRED',`needs an independent ${effect.environment} checker for ${effect.kind}.`);
    if(!checker)return block('EFFECT_RESOURCE_BUSY','requires an occupied exclusive resource.');
    const derivedEffects=(effect.derivedEffectIds??[]).map(id=>tasks.find(t=>t.effect.id===id)?.effect);
    if(derivedEffects.some(e=>!e?.rate?.exported || e.queryId!==effect.queryId))return block('EFFECT_UNRESOLVED','is missing a required derived column.');
    row.selected=pin(checker);
    const run=async()=>{
      try{
        const result=await checker.run(structuredClone({effect,derivedEffects,binding,files}));
        if(!matches(result) || result.passed===false)throw Error('Missing or different observation');
        Object.assign(row,{status:'passed',expectedHash:result.expectedHash,observedHash:result.observedHash,evidenceHash:result.evidenceHash,
          ...(result.observation?{observation:result.observation}:{})});
      }catch{
        row.status='failed';
        reject('EFFECT_OBSERVATION_FAILED',`${effect.id} did not produce a matching independent observation. ${effect.acceptance}`);
      }
    };
    // A shared capability does not require serialization. Only an explicitly
    // exclusive resource orders its own consumers within the host process.
    const key=checker.exclusiveResource;
    if(!key)return run();
    const next=(exclusive.get(key)??Promise.resolve()).then(run);
    exclusive.set(key,next);
    try{await next;}finally{if(exclusive.get(key)===next)exclusive.delete(key);}
  }));
  return rows;
}

export function verifiedEffectRows(plan,binding,dispatch,files){
  const tasks=plan.nodes.filter(n=>n.kind==='presentation-effect-check');
  const assembly=plan.nodes.find(n=>n.id==='application.assembly');
  const profile=plan.nodes.find(n=>n.id==='development.input')?.outputs.find(o=>o.id==='artifact.application-profile');
  if(!assembly || !profile || !tasks.length || !binding || dispatch?.schema!=='aisep-application-check-dispatch/1' ||
    !['allowed','policy','gates','capable','resources'].every(k=>dispatch[k]===true) || dispatch.reasons?.length!==0 ||
    !['projectId','runId','attempt','planHash'].every(k=>binding[k]===dispatch[k]) || dispatch.planHash!==plan.planHash ||
    dispatch.inputHash!==plan.source.inputHash || dispatch.profileHash!==profile.contractHash ||
    !digest(dispatch.developmentInputSha256) || (binding.developmentInputSha256!==undefined && binding.developmentInputSha256!==dispatch.developmentInputSha256) ||
    !Array.isArray(dispatch.effectChecks) || dispatch.effectChecks.length!==tasks.length || !Array.isArray(files) ||
    !Array.isArray(dispatch.files) || dispatch.files.length!==assembly.outputs.length)return [];
  const accepted=assembly.outputs.map(output=>{
    const current=files.filter(f=>f?.path===output.path);
    const checked=dispatch.files.find(f=>f?.artifactId===output.id && f.path===output.path);
    if(current.length===1 && checked?.accepted===true && checked.sha256===checked.currentSha256 && checked.sha256===current[0].sha256)return current[0];
  });
  if(!accepted.length || accepted.some(f=>!digest(f?.sha256)))return [];
  const filesHash=fileHash(accepted);
  return dispatch.effectChecks.filter(row=>{
    const task=tasks.find(t=>t.id===row?.taskId);
    return task && !task.unresolved?.length && row.status==='passed' && row.effectId===task.effect.id && row.effectHash===canonicalHash(task.effect) &&
      row.filesHash===filesHash && matches(row) && (row.selected?.id!=='aisep.desktop.collection' ||
        row.observation?.effectId===row.effectId && canonicalHash(row.observation)===row.evidenceHash &&
        canonicalHash(row.observation.expected)===row.expectedHash && canonicalHash(row.observation.actual)===row.observedHash &&
        ['projectId','runId','attempt','planHash','inputHash','developmentInputSha256','profileHash'].every(k=>row.observation.binding?.[k]===dispatch[k])) && digest(row.selected?.sha256) && row.selected.environment===task.effect.environment &&
      typeof row.selected.id==='string' && row.selected.id && Array.isArray(row.candidates) &&
      row.candidates.filter(c=>c && canonicalHash(c)===canonicalHash(row.selected)).length===1 &&
      dispatch.effectChecks.filter(other=>other?.effectId===row.effectId).length===1;
  });
}
