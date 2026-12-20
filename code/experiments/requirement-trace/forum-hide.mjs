// A frozen oracle for the T0-04 V1 contract, outside the generated workspace.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as same} from 'node:util';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const bytes = fs.readFileSync(new URL('./forum-hide.expected.json',import.meta.url));
const caseHash = '026bd176d575c486f01d2871076b3cf2e8086b071bb1600b0f1025a92f99b41e';
if (hash(bytes) !== caseHash) throw Error('Frozen forum cases changed.');
const cases = JSON.parse(bytes);
const fields = ['projectId','baselineId','releaseHash','inputHash','planHash','runId','attempt','revision','buildHash'];
export function matchesBinding(receipt,binding) {
  return receipt?.caseHash === caseHash && fields.every(key => Boolean(binding?.[key]) && receipt.binding?.[key] === binding[key]);
}
function snapshot(adapter) {
  const {topics,replies,users} = adapter.db();
  if (![topics,replies,users].every(rows=>Array.isArray(rows) && rows.length) ||
      !topics.every(row=>['topicId','title','body','authorName'].every(key=>typeof row[key] === 'string')) ||
      !replies.every(row=>['replyId','topicId','body','authorName'].every(key=>typeof row[key] === 'string') && [false,true,0,1].includes(row.hidden)) ||
      users.some(user=>!user.username || !user.role_ids_json)) throw Error('INCOMPLETE_BUSINESS_DATA');
  return {topics:topics.map(row=>({...row})),replies:replies.map(row=>({...row,hidden:Boolean(row.hidden)})),
    users:users.map(({username,role_ids_json})=>({username,roles:JSON.parse(role_ids_json)}))};
}
const digest = state => hash(JSON.stringify(state));
export async function runForumChecks({adapter,binding}) {
  const result = {schema:'aisep-forum-hide-result/1',caseHash,binding,ok:false,steps:[],queries:[],failures:[]};
  const check = (condition,id) => { if (!condition) result.failures.push(id); };
  async function actor(expected) {
    const role = expected.slice('role.'.length);
    const login = await adapter.login(role);
    if (!login.ok || !same(login.detail,[expected])) throw Error('ACTOR_MISMATCH');
    return role;
  }
  async function query(stage,ids) {
    for (const role of cases.queryRoles) {
      const before = snapshot(adapter);
      const response = await adapter.visibleReplies(cases.topic,await actor(role));
      const rows = response.json?.replies ?? response.json?.rows;
      const actual = Array.isArray(rows) ? rows.map(row=>row.replyId) : null;
      const unchanged = same(before,snapshot(adapter));
      const ok = unchanged && response.status === cases.queryStatus && same(actual,ids);
      result.queries.push({stage,role,status:response.status,actual,unchanged,ok});
      check(ok,`${stage}.${role}.visible`);
    }
  }
  try {
    if (!matchesBinding(result,binding)) throw Error('BINDING_MISSING');
    for (const reply of cases.insertReplies) {
      const response = await adapter.createReply({...reply,role:await actor('role.member')});
      if (![200,201].includes(response.status)) throw Error('SEED_FAILED');
    }
    const initial = snapshot(adapter);
    if (!cases.insertReplies.every(reply => initial.replies.some(row=>row.replyId === reply.replyId && row.topicId === reply.topicId && !row.hidden)) ||
      !initial.replies.some(row => row.hidden && row.topicId === cases.topic)) throw Error('SEED_INCOMPLETE');
    await query('before',cases.initialVisible);
    for (const [index,step] of cases.steps.entries()) {
      const role = await actor(step.role), before = snapshot(adapter);
      const response = await adapter.hideReply(step.target,role);
      const after = snapshot(adapter);
      const expected = structuredClone(before);
      if (step.change === 'target-hidden-only') {
        const matches = expected.replies.filter(row=>row.replyId === step.target && !row.hidden);
        if (matches.length !== 1) throw Error('TARGET_NOT_VISIBLE');
        matches[0].hidden = true;
      }
      const stateMatches = same(expected,after), ok = response.status === step.status && stateMatches;
      result.steps.push({id:step.id,role:step.role,status:response.status,beforeHash:digest(before),afterHash:digest(after),stateMatches,ok});
      check(ok,step.id);
      if (index === 0) await query('after-denial',cases.initialVisible);
      if (index === 1) await query('after-hide',cases.afterVisible);
    }
    await query('final',cases.afterVisible);
    result.ok = !result.failures.length;
  } catch (error) {
    result.failures.push(['SEED_FAILED','SEED_INCOMPLETE','TARGET_NOT_VISIBLE','ACTOR_MISMATCH','BINDING_MISSING'].includes(error.message)
      ? error.message : 'OBSERVATION_UNAVAILABLE');
  }
  return result;
}

// Only this source step has an exact frozen expectation. The other checks remain
// in the report, never promoted to step-level evidence by operation alone.
export function memberObservation(report,binding) {
  const expected = cases.steps[0];
  const item = report.steps.find(row=>row.id === expected.id);
  if (!item || !matchesBinding(report,binding) || binding.stepId !== 'scenario-step.member.hide') return null;
  return {binding,operationId:'action.reply.hide',actorRoles:[expected.role],expected:{status:'denied',worldUnchanged:true},
    httpStatus:item.status, observation:{operationId:'action.reply.hide',actorRoles:[item.role],
      status:item.status === expected.status ? 'denied' : item.status === 200 ? 'allowed' : 'error',
      beforeHash:item.beforeHash,afterHash:item.afterHash,changedFields:item.beforeHash === item.afterHash ? [] : null}};
}
