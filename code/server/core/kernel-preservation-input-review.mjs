import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseUnique } from '../../kernel/parse-unique.mjs';
import { digest } from '../../kernel/runtime/storage.mjs';
import { adaptPreservationInputs } from './kernel-preservation-inputs.mjs';
import { identityRenamingSafe } from './kernel-preservation.mjs';

const instruction = `你是独立业务核验者。只依据按时间排列的 sources 用户原话和实际回答，逐项核对 items 的旧操作输入、目标字段及新身份来源。接口和候选映射只是待核查的提议，不是用户授权；不能依据接口变化、名称、模型建议、预期场景或执行成功判断。问题本身及未选选项不是用户决定。仅当当前原话或实答明确支持：该操作中该字段不再由操作者提供，且应由所列身份来源决定时，才填 identity；涉及谁、何时、旧记录的范围须保持一致。原话限定仅缺少属性时使用回退值、优先使用其他值或保留已有值时，不得把无条件替代视为同一决定。actor.id 是系统身份编号，不能自动当作登录账号或身份属性；原话无法确定具体来源时填 unknown。对每项给出 currentSourceIds 中真正支持该项的 source 和逐字 quote；无依据填 unknown，不要猜。只输出 JSON：{"reviews":[{"id":"i1","decision":"identity|unknown","source":"s1","quote":"逐字片段"}]}。unknown 可省略 source 和 quote。不得输出场景、候选结果或额外字段。`;

function history(previous) {
  const prior = previous.verification;
  return [
    { sources:previous.contract.sources, scenarios:previous.contract.scenarios ?? [] },
    ...(prior?.scenarios ? [{ sources:prior.sources,
      scenarios:prior.scenarios.filter(scene => prior.passedIds?.includes(scene.id)) }] : []),
    ...(prior?.preservationHistory ?? []).filter(item => !Object.values(item.ignoredFields ?? {})
      .some(fields => Array.isArray(fields) && fields.length))
      .map(item => ({sources:item.sources,scenarios:[item.scenario]})),
  ];
}

// Reuse the full detached replay as a trigger, but never treat this provisional
// callback as authorization or send replay outcomes to the reviewer.
function viableRequests({previous, candidate, originals, beforeExtern, afterExtern}) {
  const requests = new Map();
  for (const entry of history(previous)) for (const scenario of entry.scenarios) {
    const pending = [];
    const adapted = adaptPreservationInputs({before:previous.contract,after:candidate.contract,scenario,
      sources:entry.sources,verification:candidate.verification,originals,beforeExtern,afterExtern,
      canRename:(old,next) => identityRenamingSafe(old) && identityRenamingSafe(next),
      authorizeInputAuthority:request => {
        pending.push(request);
        const source = request.sources[0];
        return source && {decision:'identity',operation:request.operation,roles:request.roles,
          mappings:request.mappings,source:source.id,quote:source.text};
      }});
    if (adapted) for (const request of pending) requests.set(JSON.stringify(request),request);
  }
  return [...requests.values()];
}

function reviewInput(previous, candidate, requests) {
  const items = [], groups = [];
  for (const request of requests) {
    const old = previous.contract.commands.find(item => item.id === request.operation);
    const next = candidate.contract.commands.find(item => item.id === request.operation);
    if (!old || !next) return;
    const ids = [];
    for (const mapping of request.mappings) {
      const id = `i${items.length + 1}`;
      ids.push(id);
      items.push({id,operation:request.operation,roles:request.roles,
        previousInput:old.input,currentInput:next.input,removedInput:mapping.field,
        target:{entity:mapping.entity,field:mapping.column},identitySource:mapping.value,
        currentSourceIds:request.sources.map(source => source.id)});
    }
    groups.push({request,ids});
  }
  if (!items.length || items.length > 24) return;
  const sources = candidate.verification.sources.map(({id,text,kind,options}) => ({id,text,
    ...(kind && {kind}),...(Array.isArray(options) && {options})}));
  return {input:{sources,items},groups};
}

function validateReview(answer, input, groups) {
  if (!answer || Object.keys(answer).some(key => key !== 'reviews') || !Array.isArray(answer.reviews) ||
      answer.reviews.length !== input.items.length) return;
  const byId = new Map();
  for (const entry of answer.reviews) {
    if (!entry || Object.keys(entry).some(key => !['id','decision','source','quote'].includes(key)) ||
        byId.has(entry.id) || entry.decision !== 'identity' || typeof entry.quote !== 'string' || !entry.quote.trim()) return;
    const item = input.items.find(candidate => candidate.id === entry.id);
    const source = input.sources.find(candidate => candidate.id === entry.source && candidate.kind !== 'question');
    if (!item || !item.currentSourceIds.includes(entry.source) || !source?.text.includes(entry.quote)) return;
    byId.set(entry.id,entry);
  }
  const reviews = new Map();
  for (const {request,ids} of groups) reviews.set(JSON.stringify(request),{
    decision:'identity',operation:request.operation,roles:request.roles,mappings:request.mappings,
    citations:ids.map(id => ({source:byId.get(id).source,quote:byId.get(id).quote})),
  });
  return reviews;
}

// One bounded independent expectation request, shared with the caller's
// preservation budget. Cached answers are scoped to exactly the same input and
// candidate; candidate-supplied reviews are never accepted as authority.
export function createInputAuthorityPreserver({previous,originals,ask,preserve,dir,beforeExtern,
  checkCurrent = () => {},mayReview = () => false}) {
  const cache = new Map();
  let reviewed = false;
  const spent = error => {
    error.inputAuthorityReviewUsed = true;
    error.peerFixes = Math.max(error.peerFixes ?? 0,1);
    return error;
  };
  async function run(candidate,afterExtern,commandCheckpoints = false) {
    const clean = {...candidate,verification:{...candidate.verification}};
    delete clean.verification.preservationInputAuthorityReview;
    try { return await preserve(clean,afterExtern,commandCheckpoints); }
    catch (error) {
      if (error?.code !== 'BUSINESS_REGRESSION' || !mayReview(clean) || clean.verification.aligned !== true ||
          clean.verification.strictAligned === false || clean.verification.denialDifferences?.length ||
          !Array.isArray(originals) || !originals.length || !Array.isArray(clean.verification.sources)) {
        throw reviewed && error?.code === 'BUSINESS_REGRESSION' ? spent(error) : error;
      }
      const requests = viableRequests({previous,candidate:clean,originals,beforeExtern,afterExtern});
      const prepared = reviewInput(previous,clean,requests);
      if (!prepared) throw reviewed ? spent(error) : error;
      const {input,groups} = prepared;
      const binding = digest({input,before:previous.contract,after:clean.contract,
        scenarios:clean.verification.scenarios,passedIds:clean.verification.passedIds,originals});
      let saved = cache.get(binding);
      if (!saved) {
        if (reviewed) throw spent(error);
        reviewed = true;
        checkCurrent();
        if (dir) writeFileSync(join(dir,'preservation-input-review-request.json'),JSON.stringify(input,null,2)+'\n');
        let answer;
        try {
          const raw = await ask('expectation',instruction,structuredClone(input),0,
            {effort:'low',lockEffort:true,responseFormat:'json_object'});
          checkCurrent();
          answer = parseUnique(raw);
        } catch (failure) {
          if (failure?.syscall || failure?.code === 'REQUEST_STOPPED' || failure?.code === 'STALE_BASE') throw failure;
          throw spent(error);
        }
        if (dir) writeFileSync(join(dir,'preservation-input-review-response.json'),JSON.stringify(answer,null,2)+'\n');
        const reviews = validateReview(answer,input,groups);
        if (!reviews) throw spent(error);
        saved = {binding,input,answer,reviews};
        cache.set(binding,saved);
      }
      const evidence = {binding:saved.binding,input:saved.input,reviews:saved.answer.reviews};
      const withReview = {...clean,verification:{...clean.verification,preservationInputAuthorityReview:evidence}};
      checkCurrent();
      try {
        return await preserve(withReview,afterExtern,commandCheckpoints,request => saved.reviews.get(JSON.stringify(request)));
      } catch (failure) { throw spent(failure); }
    }
  }
  run.reviewUsed = () => reviewed;
  return run;
}
