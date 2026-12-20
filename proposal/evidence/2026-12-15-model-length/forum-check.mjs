// Offline, revalidate declarative planning only. Never load a project or send a model request.
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';
import {parseStrictWorkflowJson} from '../../../code/agent-v1/server/requirements/space/agents/workflow/contracts.mjs';
import {validateV2SpecialistResult} from '../../../code/agent-v1/server/requirements/space/agents/workflow/v2/contracts-v2.mjs';
import {WORKFLOW_TRANSPORT_DEFAULTS as limits} from '../../../code/agent-v1/server/requirements/space/agents/workflow/workers.mjs';
const root=import.meta.dirname,text=n=>readFileSync(path.join(root,n),'utf8');
const read=n=>JSON.parse(text(n));const sha=x=>createHash('sha256').update(x).digest('hex');
const r=read('forum/generation.json'),content=text('forum/response.txt'),request=read('forum/request.json');
assert.equal(sha(content),r.contentHash);assert.equal(sha(JSON.stringify(request.messages)),r.messagesHash);
assert.equal(sha(text('forum/request.json')),r.bodyHash);assert.equal(r.finishReason,'stop');assert.equal(r.toolCalls,0);
assert.ok(r.reasoningChars<=limits.maxReasoningChars&&content.length<=limits.maxResponseChars);
const packet=JSON.parse(request.messages[1].content),answer=validateV2SpecialistResult('domain.schema',parseStrictWorkflowJson(content),packet);
const {units,propertyUnits,draft}=answer;
assert.equal(packet.evidence.sources.length,1);assert.equal(packet.evidence.sources[0].text,text('../2026-12-15-forum-v01/full.md'));
assert.equal(draft.clauseKinds.length,packet.evidence.clauses.length);
const checks=[[21,'只能编辑',/only/i],[22,'操作日志（可选）',/optional/i],[23,'禁用用户',/disabled/i],
 [27,'每页 20',/20/],[29,'标题或正文',/title or body/i],[39,'一层',/one level/i],
 [42,'软删除',/soft deletion/i],[43,'不可见',/invisible/i],[46,'任意留言或回复',/any message or reply/i],
 [47,'禁用',/disable or enable/i],[49,'可选',/optional/i],[64,'管理员删除操作',/administrator deletion/i]];
const excerpts=checks.map(([i,cn,en])=>{
 const c=packet.evidence.clauses[i],source=packet.evidence.sources[0].text.slice(c.start,c.end);
 assert.equal(c.text,source);assert.ok(source.includes(cn));const interpretation=draft.clauseKinds[i].interpretation;
 assert.match(interpretation,en);return {index:i,source,interpretation};
});
const prior=read('../2026-12-15-interaction/paired2-trace.json'),previous=read('../2026-12-15-interaction/full-trace.json');
const logNote=draft.notes.find(n=>n.includes('deletion logging is mandatory'));assert.ok(logNote);assert.equal(draft.holes.length,0);
assert.equal(prior.visibleQuestions[0].id,'gap.admin-delete-log');assert.equal(prior.userActions.answered,0);
const actions=units.flatMap(u=>u.actionIds),queries=units.flatMap(u=>u.queryIds),invariants=propertyUnits.flatMap(u=>u.invariantIds),scenarios=propertyUnits.flatMap(u=>u.scenarioIds);
const history=read('forum/baseline.json');const first27=previous.usage.total-history.usage.total_tokens;
const report={mode:'offline',calls:0,builds:0,approvals:0,scope:'declarations only',schemaValidated:true,
 input:{clauses:packet.evidence.clauses.length,obligations:packet.obligations.length},units:units.map(u=>u.id),propertyUnits:propertyUnits.map(u=>u.id),
 actions,queries,invariants,scenarios,actualImplementations:Object.fromEntries(['actions','queries','invariants','scenarios'].map(key=>[key,draft[key].length])),
 excerpts,conflict:{assumed:logNote,holes:draft.holes,stillUnanswered:prior.visibleQuestions[0].text},
 counterfactualOnly:{first27,ifReplaced28:first27+r.usage.total_tokens,oldStageLimit:read('../2026-12-15-interaction/full.json').limits.maxTokens}};
assert.deepEqual([actions.length,queries.length,invariants.length,scenarios.length],[11,7,8,5]);
if(process.argv[2]==='--save')writeFileSync(path.join(root,'forum/review.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
else assert.deepEqual(report,read('forum/review.json'));
console.log(JSON.stringify({declarations:report.schemaValidated,excerpts:report.excerpts.length,planned:[actions.length,queries.length,invariants.length,scenarios.length],implemented:report.actualImplementations,open:report.conflict.stillUnanswered,counterfactualOnly:report.counterfactualOnly}));
