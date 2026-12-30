import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {parseUnique} from '../parse-unique.mjs';
import {replay,testContract} from '../runtime/replay.mjs';
import {digest} from '../runtime/storage.mjs';
import {priorScenarioControls,publicInput} from './expectation.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const save=(dir,name,data)=>writeFileSync(join(dir,name),JSON.stringify(data,null,2)+'\n');

// Ask about the unchanged, synthetic call itself. The separate passed group is
// selected and re-executed by the preservation gate, never supplied as the
// answer to this independent review.
export async function supplementOperationBridge({ask,dir,candidate,previous,sources,gap}) {
  const plan=candidate?.verification, input=publicInput(candidate.contract,sources);
  if (!plan?.aligned || plan.strictAligned===false || plan.denialDifferences?.length ||
      !Array.isArray(plan.scenarios) || !plan.scenarios.length || !Array.isArray(plan.passedIds) ||
      !isDeepStrictEqual(plan.sources,input.sources) || !plan.now ||
      plan.scenarios.some(scene=>!plan.passedIds.includes(scene.id))) throw fail('PRESERVATION_PLAN_UNAVAILABLE');
  const overlay=testContract(candidate.contract,plan);
  const replayed=replay(overlay,overlay.scenarios,{now:plan.now,externDir:candidate.externDir});
  if (!replayed.passed) throw fail('PRESERVATION_PLAN_CHANGED');
  const history=[...(previous.contract.scenarios ?? []),
    ...(previous.verification?.scenarios ?? []).filter(scene=>previous.verification.passedIds?.includes(scene.id)),
    ...(previous.verification?.preservationHistory ?? []).map(item=>item.scenario)];
  const matches=history.filter(scene=>scene.id===gap?.rule);
  if (!matches.length || matches.some(scene=>!isDeepStrictEqual(scene,matches[0])) ||
      !Number.isSafeInteger(gap.step) || gap.step<1 || gap.step>matches[0].steps.length) throw fail('COMPARABLE_CONTROL_UNAVAILABLE');
  const scene=matches[0], step=scene.steps[gap.step-1];
  const old=previous.contract.commands.find(rule=>rule.id===step.command);
  const next=candidate.contract.commands.find(rule=>rule.id===step.command);
  if (!old || !next || gap.operation!==`commands.${step.command}` || step.expect?.status!=='ok' ||
      !Array.isArray(gap.missingFields) || !gap.missingFields.length) throw fail('COMPARABLE_CONTROL_UNAVAILABLE');
  const missing=next.input.filter(field=>!field.required && !Object.hasOwn(field,'default') &&
    !Object.hasOwn(step.input ?? {},field.id) && !old.input.some(prior=>prior.id===field.id)).map(field=>field.id).sort();
  if (!isDeepStrictEqual(missing,[...gap.missingFields].sort())) throw fail('COMPARABLE_CONTROL_UNAVAILABLE');
  const controls=priorScenarioControls({scenarios:[{...scene,steps:scene.steps.slice(0,gap.step)}]},{maxCases:1});
  if (!controls.length) throw fail('COMPARABLE_CONTROL_UNAVAILABLE');
  const signature=rule=>({id:rule.id,input:rule.input.map(({default:_default,...field})=>field),
    ...(rule.target && {target:rule.target})});
  const blind={sources:input.sources,previousControls:controls,
    interface:{previous:signature(old),current:signature(next)},
    focus:{scenario:scene.id,step:gap.step,operation:gap.operation,missingFields:missing}};
  save(dir,'preservation-operation-input.json',blind);
  const instruction=`你是独立业务核验者。previousControls 是旧版合成初态和固定调用，最后一步没有所列新增输入。接口仅解释如何调用，不决定权限或业务政策。只依据按时间排列的 sources 原话和实际回答，判断该精确调用在本轮规则适用范围内是否必须拒绝；不得依据接口可空性、操作名或模型建议猜测用户决定。已产生后果的旧记录与新建记录的适用范围不得混同，不确定则输出 {"unresolved":"原因"}。明确必须拒绝时，按公开输入层约定填写拒绝原因：本接口可空字段缺失但业务规则要求输入用 GUARD。只输出严格 JSON：{"status":"denied","code":"GUARD","source":"s1","quote":"原话或实答的逐字片段"}。不得输出其他字段、完整场景或建议值。`;
  const raw=await ask('expectation',instruction,structuredClone(blind),0,
    {effort:'low',lockEffort:true,responseFormat:'json_object'});
  let answer; try {answer=parseUnique(raw);} catch {throw fail('EXPECTATION_INVALID');}
  save(dir,'preservation-operation-response.json',answer);
  if (answer && Object.keys(answer).length===1 && typeof answer.unresolved==='string' && answer.unresolved.trim()) {
    throw fail('PRESERVATION_OPERATION_UNRESOLVED');
  }
  if (!answer || typeof answer!=='object' || Array.isArray(answer) ||
      !isDeepStrictEqual(Object.keys(answer).sort(),['code','quote','source','status']) ||
      answer.status!=='denied' || answer.code!=='GUARD' || typeof answer.quote!=='string' || !answer.quote.trim() ||
      !plan.sources.some(source=>source.id===answer.source && source.kind!=='question' && source.text.includes(answer.quote))) {
    throw fail('EXPECTATION_INVALID');
  }
  const review={scenario:scene.id,step:gap.step,operation:gap.operation,digest:digest(scene),
    missingFields:missing,...answer};
  save(dir,'preservation-operation-review.json',review);
  return {...candidate,verification:{...plan,
    preservationOperationReviews:[...(plan.preservationOperationReviews ?? []),review]}};
}
