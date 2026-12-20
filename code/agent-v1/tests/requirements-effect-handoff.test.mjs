import assert from 'node:assert/strict';
import {test} from 'node:test';
import {collection,csv,link,queryId,memberPrice} from './effect-handoff-fixture.mjs';
import {projectReleaseDevelopmentSpecification} from '../server/engine2/requirements-package-adapter.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {workingIdentity} from '../server/requirements/space/hci/governance.mjs';
import {compileDirectReleaseContract,projectOperationCapabilities} from '../server/requirements/space/hci/direct-release-compiler.mjs';
import {compileCollection,normalizeCollection} from '../server/core/collection-draft.mjs';
import {retainNumberFormats} from '../server/requirements/space/presentation-effects.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';

test('a surviving query-list cannot replace a required CSV download at handoff',()=>{
  const {spec,scope}=collection();
  assert.ok(spec.presentationBindings.some(b=>b.kind==='query-list' && b.queryId===queryId));
  spec.model.presentation.effects.shift();
  assert.throws(()=>projectReleaseDevelopmentSpecification(spec,scope),
    error=>error.code==='PRESENTATION_EFFECT_MISSING' && error.message.includes('download.csv'));
});

test('scoped engineering input keeps exactly the declared business fields, formats and observable checks',()=>{
  const {spec,scope}=collection();
  const scoped=projectReleaseDevelopmentSpecification(spec,scope);
  assert.deepEqual(scoped.model.presentation?.effects,[csv,link]);
  const [download,navigate]=scoped.presentationEffects;
  assert.deepEqual(download.columns.map(c=>c.label),['标题','价格','距离']);
  assert.deepEqual(download.allowedRoles,['role.owner']);
  assert.equal(download.status,'pending');
  assert.match(download.acceptance,/CSV/);
  assert.match(navigate.acceptance,/URL/);
  assert.ok(navigate.trigger && navigate.environment && navigate.rule && navigate.output);
  assert.throws(()=>projectReleaseDevelopmentSpecification(spec,{...scope,operationIds:[]}),{code:'PRESENTATION_EFFECT_SCOPE'});
  spec.presentationBindings.find(b=>b.kind==='query-list').columnFieldIds.pop();
  assert.throws(()=>projectReleaseDevelopmentSpecification(spec,scope),{code:'PRESENTATION_EFFECT_BINDING'});
});

test('direct release review keeps the source and observable acceptance without recording approval',()=>{
  const dir=createTempDir();
  try {
    const {space}=collection();
    const seeded=createSpaceRecord(dir,{...space,events:[],decisions:[],evidence:[],artifacts:[]});
    projectOperationCapabilities(dir,workingIdentity(seeded.space));
    const packet=compileDirectReleaseContract(dir);
    const entry=packet.suggestion.acceptance.find(a=>a.text.includes('导出 CSV'));
    assert.ok(entry?.text.includes('点击标题打开网址'));
    assert.deepEqual(packet.presentationEffects.map(e=>e.id),[csv.id,link.id]);
    assert.equal(packet.space.decisions.length,0);
  }finally{removeTempDir(dir);}
});

test('unknown, ungrounded, lossy, duplicate or hidden fields cannot reach the engineering package',()=>{
  const {spec,scope}=collection();
  for(const effects of [[],[{...csv,kind:'download.doc'}],[csv,csv],[{...csv,quote:'another source'}],
    [{...csv,fieldIds:['rowId','f2','f3']}],[{...csv,formats:[{fieldId:'f3',kind:'decimal',scale:7}]}]]){
    spec.model.presentation.effects=effects;
    assert.throws(()=>projectReleaseDevelopmentSpecification(spec,scope),{code:'PRESENTATION_EFFECT_INVALID'});
  }
});

test('fixed point precision survives release with and without CSV, with an explicit per-field display rule',()=>{
  for(const withCsv of [true,false]) for(const scale of [1,2,3,4,5,6]){
    const {spec,scope,space}=collection(undefined,{withCsv,scale});
    const [effect]=projectReleaseDevelopmentSpecification(spec,scope,space).presentationEffects;
    assert.equal(effect.kind,withCsv?'download.csv':'format.number');
    assert.deepEqual(effect.formats,[{fieldId:'f2',kind:'money',scale:2},{fieldId:'f3',kind:'decimal',scale}]);
    assert.ok(effect.rule.includes(`距离（${scale} 位小数）`) && effect.rule.includes('价格（整数分，2 位小数）'));
    assert.equal(effect.status,'pending');
    if(!withCsv)assert.match(effect.acceptance,/刷新/);
  }
});

test('numeric-only hints require every column and reject scale conflicts, fractional scales and non-cent money',()=>{
  const {spec,scope}=collection(undefined,{withCsv:false,scale:6});
  const [effect]=spec.model.presentation.effects,[price,distance]=effect.formats;
  for(const formats of [undefined,[],[price],[distance],[price,price],[{...price,scale:1},distance],
    [price,{...distance,scale:0}],[price,{...distance,scale:1.5}],[price,{...distance,scale:7}]]){
    spec.model.presentation.effects=[{...effect,formats}];
    assert.throws(()=>projectReleaseDevelopmentSpecification(spec,scope),{code:'PRESENTATION_EFFECT_INVALID'});
  }
  spec.model.presentation.effects=[effect,{...effect,id:'effect.other',formats:[price,{...distance,scale:1}]}];
  assert.throws(()=>projectReleaseDevelopmentSpecification(spec,scope),{code:'PRESENTATION_EFFECT_INVALID'});
});

test('P and R use the actual no-download intake projection and keep the numeric column at direct review',()=>{
  for(const [text,fields,kind] of [
    ['价目表，登记名称和价格，例如青釉杯 36.50。',[{label:'名称',kind:'text'},{label:'价格',kind:'money'}],'money'],
    ['跑步日记，记录距离，例如 2.75 公里。',[{label:'距离（公里）',kind:'decimal'}],'decimal'],
  ]){
    const plan=normalizeCollection({title:'记录',record:'记录',fields,states:[],edit:false,remove:false},text);
    retainNumberFormats(text,plan);
    const {space}=compileDraft(compileCollection(text,plan));
    const dir=createTempDir();
    try{
      const seeded=createSpaceRecord(dir,{...space,events:[],decisions:[],evidence:[],artifacts:[]});
      projectOperationCapabilities(dir,workingIdentity(seeded.space));
      const packet=compileDirectReleaseContract(dir);
      const [e]=packet.presentationEffects;
      assert.equal(e.kind,'format.number');assert.equal(e.quote,text);
      assert.deepEqual(e.formats,[{fieldId:`f${fields.length}`,kind,scale:2}]);
      assert.ok(packet.suggestion.acceptance.some(a=>a.text.includes(text)&&a.text.includes('2 位小数')));
      assert.equal(packet.space.decisions.length,0);
    }finally{removeTempDir(dir);}
  }
});

test('a rate change keeps its feedback, exact integer rule and ordered CSV dependency through review',()=>{
  const {spec,scope,space}=collection(memberPrice);
  const [download,,derived]=projectReleaseDevelopmentSpecification(spec,scope,space).presentationEffects;
  assert.deepEqual(derived.rate,memberPrice);
  assert.deepEqual(download.fieldIds,csv.fieldIds);
  assert.deepEqual(download.derivedEffectIds,[derived.id]);
  assert.match(download.acceptance,/会员价/);
  assert.match(derived.rule,/90%/);
  assert.match(derived.rule,/不足整分/);
  assert.equal(derived.templateSupported,true);
  const dir=createTempDir();
  try {
    const seeded=createSpaceRecord(dir,{...space,events:[],decisions:[],evidence:[],artifacts:[]});
    projectOperationCapabilities(dir,workingIdentity(seeded.space));
    const review=compileDirectReleaseContract(dir);
    assert.ok(review.suggestion.specification.semanticPlans.some(p=>p.operationId===queryId && p.sourceSpans.some(s=>s.sourceId===derived.sourceId)));
    assert.ok(review.suggestion.acceptance.some(a=>a.sourceRefs.includes(derived.sourceId) && a.text.includes(derived.quote) && a.text.includes('90%')));
    assert.equal(review.space.decisions.length,0);
  }finally{removeTempDir(dir);}
  spec.model.presentation.effects.pop();
  assert.throws(()=>projectReleaseDevelopmentSpecification(spec,scope,space),{code:'PRESENTATION_EFFECT_MISSING'});
  assert.throws(()=>projectReleaseDevelopmentSpecification(spec,scope),{code:'PRESENTATION_EFFECT_MISSING'});
});

test('a subsequent rounding choice keeps both feedback obligations on the query and the original access basis',()=>{
  const {space}=collection(memberPrice,{roundingChange:true}),dir=createTempDir();
  try{
    const seeded=createSpaceRecord(dir,{...space,events:[],decisions:[],evidence:[],artifacts:[]});
    projectOperationCapabilities(dir,workingIdentity(seeded.space));
    const packet=compileDirectReleaseContract(dir);
    const sources=space.sources.filter(s=>s.kind==='feedback');
    assert.equal(sources.length,2);
    for(const source of sources)assert.ok(packet.suggestion.specification.semanticPlans.some(p=>p.operationId===queryId &&
      p.sourceSpans.some(span=>span.sourceId===source.id && span.text===source.text)));
    assert.ok(packet.suggestion.permissionAcceptance.every(entry=>!entry.obligationId.includes('evolution')));
    const derived=packet.presentationEffects.filter(e=>e.kind==='derive.rate');
    assert.equal(derived.length,1);
    assert.deepEqual(derived[0].rate,{...memberPrice,rounding:'nearest'});
    assert.equal(packet.space.decisions.length,0);
  }finally{removeTempDir(dir);}
});

test('a review cannot accept rate feedback missing from the query source references',()=>{
  const dir=createTempDir();
  try{
    const {space}=collection(memberPrice);
    space.base.model.queries.find(q=>q.id===queryId).sourceRefs=['source.user.1'];
    const seeded=createSpaceRecord(dir,{...space,events:[],decisions:[],evidence:[],artifacts:[]});
    projectOperationCapabilities(dir,workingIdentity(seeded.space));
    assert.throws(()=>compileDirectReleaseContract(dir),e=>e.diagnostics?.some(d=>d.code==='RELEASE_SOURCE_MAPPING_REQUIRED'));
  }finally{removeTempDir(dir);}
});

test('invalid, conflicting or incomplete rate declarations fail closed',()=>{
  const {spec,scope}=collection(memberPrice);
  const derived=spec.model.presentation.effects.at(-1);
  for(const effects of [[link,derived],[csv,link,{...derived,rate:{...memberPrice,rounding:'floor'}}],
    [csv,link,{...derived,formats:[{fieldId:'f2',kind:'decimal',scale:2}]}],
    [csv,link,{...derived,formats:[{fieldId:'f3',kind:'money',scale:2}]}],
    [csv,link,{...derived,formats:null}],[csv,link,{...derived,formats:[{fieldId:'f2',kind:'money',scale:3}]}]]){
    spec.model.presentation.effects=effects;
    assert.throws(()=>projectReleaseDevelopmentSpecification(spec,scope),{code:'PRESENTATION_EFFECT_INVALID'});
  }
});
