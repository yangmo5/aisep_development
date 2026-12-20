import {load,temp,save} from './common.mjs';
import {compileComposableRules} from '../../../code/agent-v1/server/core/composable-draft.mjs';
import {compileDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {validateCompiledSpace} from '../../../code/agent-v1/server/requirements/space/drafting/draft-gate.mjs';
import {createSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {readPrototypeTrial,prototypeReadiness} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {auditCoverage} from '../../../code/agent-v1/server/core/coverage-audit.mjs';
import {projectUnderstanding} from '../../../code/agent-v1/ui/studio/trial-guide.js';
import {mkdirSync} from 'node:fs';import {join} from 'node:path';import assert from 'node:assert/strict';
const tag=process.argv[2],root=join(temp,tag);mkdirSync(root);
const archive=load('../2026-12-19-orchestrated/rerun-unified-print'),live=load('../2026-12-19-independent-checks/final-live');const results=[];
for(const [id,policy,change,wanted] of [['control','',null,'passed'],['cap-missing','每单最多5页。',null,'failed'],['cap-correct','每单最多5页。','cap','passed'],['floor-correct','每单至少4页。','floor','passed'],['band','每单至少4页，最多5页。','band','passed'],['wrong-upper','每单最多5页。','off-by-one','failed'],['extra','每单最多5页，结算前必须由另外一人复核。','cap','unmeasured'],['repeat','同一笔订单不能重复取走。','repeat','failed'],['repeat-ok','同一笔订单不能重复取走。',null,'passed'],['auth','所有退款都必须经主管审核。',null,'unmeasured'],['history','已取走的订单不能再改价。',null,'unmeasured'],['date-more','逾期后必须通知寄存人。','date','unmeasured'],['date-ok','','date','passed']]){
 const date=change==='date',text=(date?live.turns[0].body.text:archive.text)+policy;
 const {rules}=JSON.parse((date?live:archive).calls[0].content);
 if(!date){const last=rules.actions.at(-1);rules.examples[0].steps.at(-1).input.pages=5;
 if(['cap','band','off-by-one'].includes(change))last.checks.push({when:'pages <= '+(change==='off-by-one'?6:5),message:'超过单笔上限'});
 if(['floor','band'].includes(change))last.checks.push({when:'pages >= 4',message:'未达起印量'});
 if(change==='repeat')last.checks[0].when="find(orders, r => r.id == orderId).status != '待印'";
 }
 const dir=join(root,id);mkdirSync(dir);const {draft}=compileComposableRules(text,rules),{space,diagnostics}=compileDraft(draft);assert.deepEqual(diagnostics,[]);assert(validateCompiledSpace(space).ok);const audit=auditCoverage(text,space);
 createSpaceRecord(dir,space);prototypeReadiness(dir);const t=readPrototypeTrial(dir,{},{readOnlyChecks:true});const guide=projectUnderstanding(t,t.working,{locale:'zh-CN'});
 const r={id,text,policy,change,wanted,audit,examples:t.flowCheck.status,status:t.businessCheck?.status,report:t.businessCheck,guide};results.push(r);console.log(id,wanted,r.status,r.report?.checks.map(c=>[c.path,c.reason,c.at]));
}
save(tag,results);if(tag!=='baseline')for(const r of results){assert.equal(r.examples,'passed');assert.equal(r.status,r.wanted,r.id)}
