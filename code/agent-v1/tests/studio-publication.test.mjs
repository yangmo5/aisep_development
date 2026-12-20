import {test} from 'node:test';
import assert from 'node:assert/strict';
import {publishedPreview, applicationEvidence} from '../ui/studio/lifecycle.js';

const projectId = 'p_studio';
function fixture() {
  const buildHash = 'f'.repeat(64), inputHash = 'c'.repeat(64), planHash = 'a'.repeat(64), revision = 'rev_004';
  const published = {projectId,source:{inputHash},status:'published',revision,buildHash,planHash,attempt:1,runId:'run_1'};
  return {schema:'aisep-project-lifecycle/1',projectId,preview:{revision,buildHash,url:'/p/p_studio/rev_004/index.html'},
    development:{current:true,inputHash,taskPlan:{planHash,current:true},publication:{published}}};
}
test('App preview accepts only the pinned published revision of the selected project', () => {
  const state = fixture();
  assert.equal(publishedPreview(state,projectId),state.preview.url);
  assert.equal(publishedPreview(state,'other'),'');
  for (const change of [{buildHash:'0'.repeat(64)},{revision:'rev_003'},{status:'failed'},{planHash:'old'},
    {source:{inputHash:'old'}},{projectId:'other'}]) {
    const view = fixture(); Object.assign(view.development.publication.published,change);
    assert.equal(publishedPreview(view,projectId),'');
  }
  for (const url of ['/p/p_studio/live/index.html','/p/p_studio/rev_005/index.html','/p/other/rev_004/index.html','https://example.com/']) {
    const view = fixture();view.preview.url = url;assert.equal(publishedPreview(view,projectId),'');
  }
  state.development.current = false;
  assert.equal(publishedPreview(state,projectId),'');
});

test('App keeps boundary comparisons separate and only shows the current verified application', () => {
  const state = fixture(), published = state.development.publication.published;
  published.applicationCertified = true;
  Object.assign(published.source,{baselineId:'v1',releaseHash:'r1'});
  const binding = {...published,...published.source};
  const comparison = {binding,rows:[{id:'padded'}],caseHash:'c'.repeat(64),reportHash:'d'.repeat(64)};
  state.development.inputComparison = comparison;
  const projected = () => applicationEvidence(state,projectId);
  assert.deepEqual(projected().inputComparison,comparison);
  assert.equal(projected().steps.length,0);
  assert.equal(projected().confirmed,false);
  for(const key of ['attempt','inputHash','projectId','runId','buildHash','revision','planHash','baselineId','releaseHash']) {
    comparison.binding = {...binding,[key]:'other'};
    assert.equal(projected().inputComparison,null);
  }
  comparison.binding = binding;
  published.applicationCertified = false;
  assert.equal(projected().inputComparison,null);
});

test('App links frozen observations to their own published build and never infers delivery', () => {
  const state = fixture();
  const published = state.development.publication.published;
  const binding = {...published,...published.source};
  const row = {binding,scenarioId:'scenario',stepId:'step',basis:{operationId:'action.return'},
    external:{origin:'external_frozen',status:'passed',httpStatus:403,recordedAt:'2026-12-13T17:23:09Z'}};
  state.development.requirementEvidence = [row, {...row,external:{status:'missing'}},
    {...row,binding:{...binding,attempt:2}}, {...row,binding:{...binding,buildHash:'different'}}];
  const result = applicationEvidence(state, projectId);
  assert.equal(result.steps.length,1);
  assert.equal(result.steps[0].httpStatus,403);
  assert.equal(result.confirmed,false);
  state.delivery = {confirmed:true};
  row.external.status = 'failed';
  assert.equal(applicationEvidence(state,projectId).confirmed,true);
  assert.equal(applicationEvidence(state,projectId).steps[0].status,'failed');
  state.development.current = false;
  assert.equal(applicationEvidence(state,projectId),null);
});
