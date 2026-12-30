import {isDeepStrictEqual} from 'node:util';
import {parseUnique} from '../parse-unique.mjs';
import {replay,testContract} from '../runtime/replay.mjs';

const record=value=>value!==null && typeof value==='object' && !Array.isArray(value);

// This proposes only a narrower return shape. The source review, replay,
// preservation gate and regenerated page must still pass independently.
export async function projectRoleQuery({candidate,previous,sources,sourceReview,ask,migrationFacts}) {
  const blocked=reason=>({status:'unresolved',reason});
  const {rule,role,field}=sourceReview ?? {};
  const proof=candidate?.verification;
  if (sourceReview?.status!=='unresolved' || sourceReview.reason!=='SOURCE_REVIEW_INCOMPLETE' ||
      !rule?.startsWith('queries.') || !field || field.startsWith('_') || !Array.isArray(sourceReview.assessedReviews) ||
      !proof?.aligned || proof.strictAligned===false || proof.denialDifferences?.length || proof.disagreements?.length ||
      !Array.isArray(proof.scenarios) || !proof.scenarios.length || !Array.isArray(proof.passedIds) ||
      !proof.scenarios.every(scene=>proof.passedIds.includes(scene.id))) return blocked('PROJECTION_UNAVAILABLE');
  const query=candidate.contract.queries.find(item=>`queries.${item.id}`===rule);
  const old=previous?.contract?.queries.find(item=>item.id===query?.id);
  const review=sourceReview.assessedReviews.find(item=>item.rule===rule && item.role===role);
  const unknown=review?.policies?.filter(policy=>policy.decision==='unknown' && policy.fields?.includes(field)) ?? [];
  const denied=review?.policies?.filter(policy=>policy.decision==='deny' && policy.fields?.includes(field)) ?? [];
  const separate=(left,right)=>{
    if (!['existing','created'].includes(left.cohort) || !['existing','created'].includes(right.cohort) ||
        left.cohort===right.cohort || !left.discriminator || left.discriminator!==right.discriminator) return false;
    const entity=migrationFacts?.entities?.find(item=>item.entity===query?.entity);
    const partition=entity?.fields?.find(item=>item.field===left.discriminator);
    return migrationFacts?.method==='isolated-layout-transfer' && Number.isSafeInteger(entity?.records) &&
      entity.records>0 && partition?.separated===true && partition.migrated?.source==='added-field-default' &&
      partition.migrated.verifiedRows===entity.records;
  };
  if (!query || query.impl || !old || old.entity!==query.entity || !query.fields.includes(field) ||
      old.fields.includes(field) || !old.fields.every(item=>query.fields.includes(item)) ||
      !unknown.length || denied.some(deny=>unknown.some(item=>!separate(deny,item)))) return blocked('PROJECTION_UNAVAILABLE');
  try {
    const independent=testContract(candidate.contract,proof);
    if (!replay(candidate.contract,candidate.contract.scenarios,{now:proof.now,externDir:candidate.externDir}).passed ||
        !replay(independent,independent.scenarios,{now:proof.now,externDir:candidate.externDir}).passed)
      return blocked('PROJECTION_BASE_CHANGED');
  } catch { return blocked('PROJECTION_BASE_CHANGED'); }
  const publicSources=sources.map(({text,kind},i)=>({id:`s${i+1}`,text,...(kind && {kind})})).filter(item=>item.kind!=='question');
  const describe=({id,entity,fields,where,roles})=>({id,entity,fields,where,roles});
  const input={kind:'role-projection-review',sources:publicSources,
    proposal:{query:describe(query),previousFields:[...old.fields],removeField:field,
      proposedFields:query.fields.filter(item=>item!==field)},
    otherQueries:candidate.contract.queries.filter(item=>item.id!==query.id).map(describe),
    ...(candidate.design && {design:candidate.design})};
  const prompt=`你是独立业务核验者。sources 是原话和实答；proposal 是待评估的查询返回字段收窄，otherQueries 和 design 是候选设计，不构成授权。假设只从该查询返回字段中移除 removeField，过滤、角色、记录顺序、动作和其他查询均不变。判断是否会丢失用户明确需要的业务内容、角色工作、旧记录可见性、本人和他人的区别，或对结果状态的必要观察；候选命名和运行成功不能代替依据。只有确实保留原话要求时输出 compatible；会丢失输出 incompatible，无法确定输出 unknown。列出必须重新检查的 UI 绑定和正反行为。逐条引用可核对的 source 和原句。不要推导新权限，不把本判断当作用户批准。只输出 JSON：{"decision":"compatible|incompatible|unknown","reason":"...","citations":[{"source":"s1","quote":"..."}],"recheck":["..."]}。`;
  let answer;
  try { answer=parseUnique(await ask('expectation',prompt,input,0,{effort:'low',lockEffort:true,responseFormat:'json_object'})); }
  catch (error) {
    if (error?.code==='STALE_BASE' || error?.code==='REQUEST_STOPPED') throw error;
    return blocked('PROJECTION_REVIEW_UNAVAILABLE');
  }
  const valid=record(answer) && isDeepStrictEqual(Object.keys(answer).sort(),['citations','decision','reason','recheck']) &&
    answer.decision==='compatible' && typeof answer.reason==='string' && answer.reason.trim() &&
    Array.isArray(answer.citations) && answer.citations.length>0 && answer.citations.length<=16 &&
    answer.citations.every(item=>record(item) && isDeepStrictEqual(Object.keys(item).sort(),['quote','source']) &&
      typeof item.quote==='string' && item.quote.trim() && publicSources.some(source=>source.id===item.source && source.text.includes(item.quote))) &&
    Array.isArray(answer.recheck) && answer.recheck.length>0 && answer.recheck.length<=16 &&
    answer.recheck.every(item=>typeof item==='string' && item.trim());
  if (!valid) return {status:'unresolved',reason:'PROJECTION_REVIEW_UNRESOLVED',review:answer};
  const next={
    ...candidate,
    contract:structuredClone(candidate.contract),
    verification:structuredClone(candidate.verification),
    ...(candidate.report && {report:structuredClone(candidate.report)}),
  };
  next.contract.queries.find(item=>item.id===query.id).fields=query.fields.filter(item=>item!==field);
  function projectScenes(scenes) {
    return scenes.map(scene=>({...scene,steps:scene.steps.map(step=>{
      if (step.query!==query.id || step.expect?.status!=='ok' || !Array.isArray(step.expect.rows)) return step;
      return {...step,expect:{...step.expect,rows:step.expect.rows.map(row=>{
        const projected={...row};delete projected[field];return projected;
      })}};
    })}));
  }
  next.contract.scenarios=projectScenes(next.contract.scenarios);
  next.verification.scenarios=projectScenes(next.verification.scenarios);
  const projection={method:'independent-projection-review',rule,field,review:answer,
    originalContractScenarios:structuredClone(candidate.contract.scenarios),
    originalVerificationScenarios:structuredClone(proof.scenarios)};
  next.verification.preservationProjectionReviews=[...(proof.preservationProjectionReviews ?? []),projection];
  try {
    const own=replay(next.contract,next.contract.scenarios,{now:proof.now,externDir:next.externDir});
    const overlay=testContract(next.contract,next.verification);
    const independent=replay(overlay,overlay.scenarios,{now:proof.now,externDir:next.externDir});
    if (!own.passed || !independent.passed) return blocked('PROJECTED_REPLAY_FAILED');
    next.report=own;
  } catch { return blocked('PROJECTED_REPLAY_FAILED'); }
  // Retain every other policy and source unchanged; the omitted column is not
  // silently converted into an allow. The full original review remains stored.
  const reviews=structuredClone(sourceReview.assessedReviews).map(item=>item.rule!==rule ? item : {...item,
    policies:item.policies.flatMap(policy=>{
      if (!Array.isArray(policy.fields) || !policy.fields.includes(field)) return [policy];
      const fields=policy.fields.filter(value=>value!==field);
      return fields.length ? [{...policy,fields}] : [];
    })});
  return {status:'proposed',candidate:next,projection,reviews};
}
