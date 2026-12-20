import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DEFAULT_TEMPLATE_ROOT, TEMPLATE_MANIFEST, assessTemplateManifest, evaluateRequirementTemplateRuntime, isTemplatePinsCurrent} from '../agent-v1/server/requirements/template-manifest.mjs';

const assess = assessTemplateManifest;
const codes = gaps => gaps.map(gap => gap.code);
const prior = pins => ({approval:pins,run:pins,requirementsPackage:pins});

test('four source adapters and three review projections are current only with real mapping evidence',()=>{
  const report=assess();
  assert.deepEqual(report.diagnostics,[]);
  assert.deepEqual(report.needsReview,[]);
  assert.equal(report.current.templatesCurrent,true);
  assert.equal(report.verification.mapping,'passed');
  assert.equal(report.verification.externalBusinessVerification,'pending');
  assert.equal(report.registry.executableCurrentAdapterIds.length,4);
  assert.equal(report.registry.reviewProjectionIds.length,3);
  assert.equal(report.registry.unsupportedManual.length,52);
  assert.ok(isTemplatePinsCurrent(report.pins,report));
  for (const row of [...report.templates,...report.projections]) {
    assert.equal(row.status,'current');
    assert.equal(row.requiredInputs.changed,false);
  }
  const missing=structuredClone(TEMPLATE_MANIFEST);
  missing[0].tests=['test/nonexistent-coverage.test.mjs'];
  const absent=assess({manifest:missing});
  assert.ok(codes(absent.diagnostics).includes('TEMPLATE_MANIFEST_TEST_MISSING'));
  assert.equal(absent.current.templatesCurrent,false);
});

test('a body edit alone invalidates old approvals, runs and packages even when the field list is identical',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-english-mapping-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  for (const {templateId} of TEMPLATE_MANIFEST) {
    const name=templateId+'_template.md';
    fs.copyFileSync(path.join(DEFAULT_TEMPLATE_ROOT,name),path.join(root,name));
  }
  const {pins}=assess({root});
  const priorPins=prior(pins);
  assert.equal(assess({root,priorPins}).current.approvals,true);
  const file=path.join(root,'inventory_management_template.md');
  fs.appendFileSync(file,'\nAn unreviewed wording change.\n');
  const result=assess({root,priorPins});
  assert.equal(result.templates.find(t=>t.templateId==='inventory_management').requiredInputs.changed,false);
  assert.ok(codes(result.diagnostics).includes('TEMPLATE_MANIFEST_BODY_CHANGED'));
  for(const kind of ['approvals','runs','requirementsPackages']) assert.equal(result.current[kind],false);
  assert.equal(isTemplatePinsCurrent(pins,result),false);
  const source=fs.readFileSync(file,'utf8').replace('- counting rule','- altered counting rule');
  fs.writeFileSync(file,source);
  assert.ok(codes(assess({root}).diagnostics).includes('TEMPLATE_MANIFEST_REQUIRED_INPUTS_CHANGED'));
});

test('adapter selection, unverified quality claims and pending inventory policies are distinct',()=>{
  const plain={entities:[{id:'stock',name:'Stock'}]};
  assert.deepEqual(evaluateRequirementTemplateRuntime(plain).assessment.selected.map(t=>t.id),['requirement_engineering','domain_modeling']);
  const input={...plain,sources:[{id:'source.user.1',text:'Warehouse inventory.'}],qualities:[{id:'latency'}]};
  const before=structuredClone(input);
  const result=evaluateRequirementTemplateRuntime(input);
  assert.deepEqual(input,before);
  assert.equal(result.assessment.selected.length,4);
  for(const item of result.assessment.selected)assert.equal(item.contentHash,TEMPLATE_MANIFEST.find(r=>r.templateId===item.id).sourceHash);
  assert.ok(codes(result.assessment.gaps).includes('INVENTORY_STOCK_MOVEMENT_UNMODELED'));
  assert.ok(codes(result.assessment.gaps).includes('REQUIREMENTS_QUALITY_THRESHOLD_MISSING'));
  assert.ok(codes(result.asks.gaps).includes('QUALITY_MEASUREMENT_CONTRACT_MISSING'));
  assert.equal(result.qualityContract.complete,false);
  assert.equal(result.claims.realMeasurementExecuted,false);
  assert.equal(result.claims.createsBusinessPolicy,false);
  assert.equal(result.reviews.externalVerification,'pending');
  assert.deepEqual(result.reviews.templates.map(t=>t.templateId),['traceability','runnable_acceptance','ui_ux_flow']);
});

test('a saved list requires an actual query or scenario observation and a readable plan binding',()=>{
  const input={entities:[{id:'store',fields:[{id:'items',valueType:{kind:'list'}}]}],actions:[{id:'add',effects:[{fieldId:'items'}]}]};
  const observe=(id,semanticPlans=[])=>evaluateRequirementTemplateRuntime(input,{queryModule:{queries:[{id:'read',source:{op:'field',id}}]},semanticPlans}).asks;
  const unrelated=observe('other');
  assert.ok(codes(unrelated.gaps).includes('REQUIREMENTS_LIST_READBACK_UNOBSERVED'));
  assert.ok(codes(observe('items').gaps).includes('REQUIREMENTS_OBSERVATION_SLOT_UNMAPPED'));
  const bound=observe('items',[{mappings:[{slot:'observes',targetKind:'query',objectId:'read'}]}]);
  assert.deepEqual(bound.queriesObserved,[{fieldId:'items',queryIds:['read']}]);
  assert.ok(!codes(bound.gaps).some(code=>['REQUIREMENTS_LIST_READBACK_UNOBSERVED','REQUIREMENTS_OBSERVATION_SLOT_UNMAPPED'].includes(code)));
  assert.equal(bound.claims.executesQueries,false);
});
