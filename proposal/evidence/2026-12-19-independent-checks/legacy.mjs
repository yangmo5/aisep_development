// Historical compatibility only: current intake would reject this model output.
import {load,save,temp} from './common.mjs';
import {compileComposableRules} from '../../../code/agent-v1/server/core/composable-draft.mjs';
import {compileDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {validateCompiledSpace} from '../../../code/agent-v1/server/requirements/space/drafting/draft-gate.mjs';
import {createSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {readPrototypeTrial,prototypeReadiness} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {auditCoverage} from '../../../code/agent-v1/server/core/coverage-audit.mjs';
import {mkdirSync} from 'node:fs';import {join} from 'node:path';import assert from 'node:assert/strict';
const tag=process.argv[2],dir=join(temp,tag);mkdirSync(dir);
const source='../2026-12-19-new-task/first-open',j=load(source),text=j.turns.map(t=>t.body.text??t.body.answers[0].text).join('\n'), {rules}=JSON.parse(j.calls.at(-1).content);
const {draft}=compileComposableRules(text,rules),{space,diagnostics}=compileDraft(draft);assert.deepEqual(diagnostics,[]);assert(validateCompiledSpace(space).ok);const intakeAudit=auditCoverage(text,space);assert(!intakeAudit.ok);
createSpaceRecord(dir,space);const read=()=>readPrototypeTrial(dir,{},{readOnlyChecks:true}),before=read();const ready=prototypeReadiness(dir),after=read();
const result={source,text,liveCalls:0,legacy:true,intakeAudit,before:before.businessCheck?.status,readiness:ready.businessStatus,flow:after.flowCheck.status,business:after.businessCheck,unchanged:before.worldHash===after.worldHash};
save(tag,result);console.log(result,after.businessCheck?.checks);assert.equal(result.flow,'passed');assert.equal(result.before,'unmeasured');assert.equal(result.business.status,'failed');assert.equal(result.business.checks[0].reason,'manual-clock');assert(result.unchanged);
