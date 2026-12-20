import assert from 'node:assert/strict';
import {test} from 'node:test';
import {compileCollection,normalizeCollection} from '../server/core/collection-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {materializeCandidate} from '../server/requirements/space/materialize.mjs';
import {directPresentationBinding} from '../server/requirements/space/hci/direct-release-compiler.mjs';
import {engineeringFixture} from './effect-handoff-fixture.mjs';
import {buildApplicationScaffold} from '../server/harness/application-scaffold-seeder.mjs';

export function personalFixture(options={}){
  const request='我想随时更新几门课各学了多少节。';
  const plan=normalizeCollection({title:'学习进度',record:'课程',states:[],edit:true,remove:true,fields:[{label:'课程名',kind:'text',required:true},{label:'当前节数',kind:'integer',min:0}],...options},request);
  const {space}=compileDraft(compileCollection(request,plan));
  return fixtureFromSpace(space);
}
function fixtureFromSpace(space){
  const {specification:spec}=materializeCandidate(space,{});
  spec.presentationBindings=[...spec.model.actions.map(operation=>directPresentationBinding({kind:'command',operation})),
    ...spec.queryModule.queries.map(operation=>directPresentationBinding({kind:'query',operation}))];
  return engineeringFixture(spec);
}
test('a plain personal list can use the local application pipeline without an export or visual effect',()=>{
  const result=buildApplicationScaffold(personalFixture());
  assert.equal(result.prefilled,true);
  assert.equal(result.processApplication,true);
  const client=result.files.find(f=>f.path==='application/public/app.js').bytes.toString();
  assert.match(client,/action.collection.edit/);
  assert.match(client,/edit.rowId/);
  assert.match(client,/当前节数/);
});
