// Repeatable diagnosis of the sealed shared-job feedback, with no requests or user approvals.
import assert from 'node:assert/strict';import path from 'node:path';import fs from 'node:fs';
import {readSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {resolveFeedbackScope} from '../../../code/agent-v1/server/requirements/space/hci/feedback-scope.mjs';
import {relatedStructuralScopeTargets} from '../../../code/agent-v1/server/requirements/space/hci/feedback-structural-scope.mjs';
const {id:projectId,text}=JSON.parse(fs.readFileSync(path.join(import.meta.dirname,'print-change-initial/result.json')));
const projectDir=path.resolve('code/data/studio-engineering-1217unseen','projects',projectId);
const {space}=readSpaceRecord(projectDir);
const read=(text,reference=null)=>resolveFeedbackScope(space,{projectDir,projectId,text,reference,readOnly:true});
const selected=read(text),role=read('把提交人的名称改为委托人');
const deps=relatedStructuralScopeTargets(space,[{kind:selected.target.kind,id:selected.target.id}]);
console.log('inferred',selected.target.id,'related',deps.map(d=>d.id));
assert.equal(selected.target.id,'action.printTask.start');assert.ok(deps.some(v=>v.id==='field.printTask.records'));
assert.equal(role.target.id,'role.submitter');assert.equal(read(text,{objectId:'role.submitter',objectKind:'role'}).target.id,'role.submitter');
console.log('Action conditions, role rename and quoted role remain distinct.');
