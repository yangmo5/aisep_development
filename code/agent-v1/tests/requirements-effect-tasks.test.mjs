import assert from 'node:assert/strict';
import {test} from 'node:test';
import {collection,csv,link,taskFixture,memberPrice} from './effect-handoff-fixture.mjs';
import {developmentInputHash,validateDevelopmentInput,renderRdlPlanMarkdown,projectReleaseDevelopmentSpecification} from '../server/engine2/requirements-package-adapter.mjs';
import {buildApplicationScaffold} from '../server/harness/application-scaffold-seeder.mjs';
import {buildHarnessInstructions} from '../server/harness/task-package.mjs';
import {buildDevelopmentTaskPlan,validateDevelopmentTaskPlan,developmentTaskImpact} from '../server/engine2/development-task-plan.mjs';
import {applicationDeliveryFailureCheck} from '../server/harness/deepseek-executor.mjs';
import {dispatchApplicationChecks} from '../server/engine2/application-check-dispatch.mjs';
import {decidePublication,publicationInputs} from '../server/engine2/publication-evidence.mjs';
import {canonicalHash} from '../server/requirements/identity.mjs';
import {checkPresentationEffects} from '../server/engine2/presentation-effect-evidence.mjs';
import {buildDevelopmentTaskGraph} from '../server/engine2/development-task-graph.mjs';

const sha='8'.repeat(64);
test('number-only releases retain the exact precision in a separate task, instructions and evidence gate',()=>{
  const fixture=taskFixture(collection(undefined,{withCsv:false,scale:6}).spec);
  const {plan}=attempt(fixture),scaffold=buildApplicationScaffold(fixture);
  const task=plan.nodes.find(n=>n.id==='verify.effect.format.number');
  assert.deepEqual(task.effect.fieldIds,['f2','f3']);
  assert.equal(task.effect.formats[1].scale,6);
  assert.notEqual(task.status,'completed');
  assert.ok(plan.gaps.some(g=>g.taskId===task.id));
  for(const body of [scaffold.brief,renderRdlPlanMarkdown(fixture.developmentInput),buildHarnessInstructions({...fixture,scaffold})]){
    assert.match(body,/effect\.format\.number/);assert.match(body,/距离（6 位小数）/);
  }
  assert.ok(!plan.nodes.some(n=>n.effect?.kind==='download.csv'));
});
test('CSV checks consume only exported derived columns and their sources without serializing link verification',()=>{
  for(const exported of [true,false]){
    const fixture=taskFixture(collection({...memberPrice,exported}).spec);
    const plan=buildDevelopmentTaskPlan(fixture);
    const checks=plan.nodes.filter(n=>n.kind==='presentation-effect-check');
    assert.equal(checks.length,3);
    for(const node of checks.slice(0,2)){
      const needed=node.effect.id===csv.id && exported;
      assert.equal(node.inputs.some(i=>i.artifactId==='artifact.effect.derive.rate'),needed);
      assert.equal(node.sourcePins.some(pin=>pin.id===fixture.developmentInput.presentationEffects.at(-1).sourceId),needed);
      assert.ok(!node.predecessorIds.includes('verify.effect.derive.rate'));
    }
    const scaffold=buildApplicationScaffold(fixture);
    assert.ok(scaffold.prefilled && scaffold.brief.includes('会员价') && scaffold.brief.includes('effect.derive.rate'));
    fixture.developmentInput.presentationEffects.pop();
    assert.throws(()=>buildApplicationScaffold(fixture),{code:'PRESENTATION_EFFECT_MISSING'});
  }
});
test('rounding corrections keep earlier pricing feedback for the rate and CSV checks only',()=>{
  const {spec}=collection(memberPrice,{roundingChange:true}),fixture=taskFixture(spec);
  const sources=spec.model.sources.filter(s=>s.kind==='feedback');
  const plan=buildDevelopmentTaskPlan(fixture);
  for(const task of plan.nodes.filter(n=>n.effect)){
    const expected=task.effect.kind!=='navigate.url';
    for(const source of sources)assert.equal(task.sourcePins.some(pin=>pin.id===source.id),expected);
  }
  const instructions=buildHarnessInstructions({...fixture,scaffold:buildApplicationScaffold(fixture)});
  for(const source of sources)assert.ok(instructions.includes(source.text));
});

test('input hash, persisted validation, generated PLAN and both Harness paths retain the obligations',()=>{
  const fixture=taskFixture(),input=fixture.developmentInput;
  assert.deepEqual(validateDevelopmentInput(input).issues,[]);
  const changed=structuredClone(input);
  changed.presentationEffects[0].formats[0].kind='decimal';
  assert.notEqual(developmentInputHash(changed),input.inputHash);
  changed.inputHash=developmentInputHash(changed);
  assert.equal(validateDevelopmentInput(changed).valid,false);
  const scaffold=buildApplicationScaffold(fixture);
  for(const body of [renderRdlPlanMarkdown(input),scaffold.brief,...[scaffold,{...scaffold,brief:'Older brief without interactions'},null].map(s=>
    buildHarnessInstructions({scaffold:s,developmentInput:input}))]){
    for(const effect of [csv,link]){
      assert.ok(body.includes(effect.id) && body.includes(effect.quote) && body.includes(effect.queryId));
    }
  }
  delete input.presentationEffects;
  input.inputHash=developmentInputHash(input);
  assert.equal(validateDevelopmentInput(input).valid,false);
  assert.throws(()=>buildApplicationScaffold(fixture),{code:'PRESENTATION_EFFECT_MISSING'});
});

test('a price change keeps data and add tasks intact, but requires fresh assembly and export observations',()=>{
  const previousPlan=buildDevelopmentTaskPlan(taskFixture());
  const nextPlan=buildDevelopmentTaskPlan(taskFixture(collection(memberPrice).spec));
  const impact=developmentTaskImpact({previousPlan,nextPlan});
  assert.deepEqual(impact.addedTaskIds,['verify.effect.derive.rate']);
  for(const id of ['application.assembly','verify.effect.download.csv','development.checks'])assert.ok(impact.invalidatedTaskIds.includes(id));
  for(const id of ['implement.contract.action.action.collection.add','implement.contract.data.entity.collection'])assert.ok(impact.unaffectedTaskIds.includes(id));
  assert.equal(impact.executionAuthorized,false);
  const incremental=buildApplicationScaffold({...taskFixture(collection(memberPrice).spec),baseManifest:['application/public/app.js']});
  assert.equal(incremental.prefilled,false);
  assert.ok(!incremental.files.some(f=>f.path==='application/public/app.js'));
  assert.match(incremental.brief,/effect\.derive\.rate/);
});

test('unavailable host verification and unanswered choices are not model repair tasks',()=>{
  for(const suffix of ['EFFECT_CHECK_REQUIRED','EFFECT_RESOURCE_BUSY','EFFECT_UNRESOLVED']){
    assert.equal(applicationDeliveryFailureCheck({code:`APPLICATION_DISPATCH_${suffix}`}).repairable,false);
  }
  assert.notEqual(applicationDeliveryFailureCheck({code:'APPLICATION_DISPATCH_EFFECT_OBSERVATION_FAILED'}).repairable,false);
});

test('six additional declarations retain their checks and cannot silently prefill a list-only app',()=>{
  const {spec,scope}=collection();
  const fields=[['preview.color',1],['preview.markdown',1],['reveal.card',2],['plot.location',2],['play.audio',1],['download.srt',3]];
  const extra=structuredClone(spec.queryModule.queries[0].resultType.elementType.fields[1]);extra.id='f5';
  const q=spec.queryModule.queries[0],list=spec.presentationBindings.find(b=>b.kind==='query-list');
  q.resultType.elementType.fields.push(extra);q.projection.fields.f5={...q.projection.fields.f1,fieldId:'f5'};
  list.columnFieldIds.push('f5');list.resultFields.push({...list.resultFields[1],fieldId:'f5',controlId:'control.extra'});
  for(const [kind,count] of fields){
    spec.model.sources[0].text+=' '+kind;
    spec.model.presentation.effects.push({...link,id:'effect.'+kind,kind,quote:kind,fieldIds:['f1','f4','f5'].slice(0,count)});
  }
  const result=projectReleaseDevelopmentSpecification(spec,scope);
  assert.equal(result.presentationEffects.length,8);
  for(const e of result.presentationEffects.slice(2))assert.ok(e.trigger && e.acceptance && !e.templateSupported && e.status==='pending');
  const fixture=taskFixture(spec),scaffold=buildApplicationScaffold(fixture);
  assert.equal(scaffold.prefilled,false);
  for(const [kind] of fields)assert.ok(scaffold.notes.some(note=>note.includes(kind)));
});

function attempt(fixture=taskFixture()){
  const plan=buildDevelopmentTaskPlan(fixture);
  const binding={planHash:plan.planHash,inputHash:plan.source.inputHash,projectId:'test',runId:'isolated',attempt:1,
    developmentInputSha256:sha,profileHash:fixture.profile.profileHash};
  const files=plan.nodes.find(n=>n.id==='application.assembly').outputs.map(({path})=>({path,sha256:sha}));
  return {plan,binding,files,currentFiles:files,registered:fixture.profile.contract.verification.suites,
    resources:true,gates:true,policy:true};
}

test('effect checks are independent siblings tied to the quoted source, assembly files and aggregate checks',()=>{
  const {plan}=attempt();
  const checks=plan.nodes.filter(n=>n.kind==='presentation-effect-check');
  assert.deepEqual(checks.map(c=>c.effect.id),[csv.id,link.id]);
  for(const task of checks){
    assert.ok(task.sourcePins.some(pin=>pin.id===csv.sourceId));
    assert.ok(task.inputs.some(i=>i.artifactId==='artifact.application-file.public/app.js'));
    assert.ok(task.successorIds.includes('development.checks'));
    assert.ok(!task.predecessorIds.some(id=>checks.some(c=>c.id===id)));
    assert.equal(task.status,'pending');
  }
  assert.equal(plan.executionScheduled,false);
});

test('a passing generic checker and exact file hashes cannot stand in for missing browser observations',async()=>{
  const input=attempt();let saved,calls=0;
  await assert.rejects(dispatchApplicationChecks({...input,save:row=>{saved=row;},verify:()=>{calls++;return {ok:true};}}),
    {code:'APPLICATION_DISPATCH_EFFECT_CHECK_REQUIRED'});
  assert.equal(calls,0);
  assert.ok(saved.reasons.some(reason=>reason.message.includes(csv.id)));
  const accepted=publicationInputs(input.plan).map(item=>({...item,...input.binding,sha256:sha}));
  const result=decidePublication({...input,accepted,currentHash:()=>sha});
  assert.equal(result.allowed,false);
  for(const id of [csv.id,link.id])assert.ok(result.reasons.some(r=>r.code==='PUBLICATION_EFFECT_EVIDENCE_REQUIRED'&&r.message.includes(id)));
});

test('invalid duplicate and self dependencies stay visible, with no removal of missing producers or cycles',()=>{
  const {plan}=attempt();
  for(const [code,modify] of [
    ['TASK_PLAN_EDGE_DUPLICATE',p=>p.edges.push({...p.edges[0]})],
    ['TASK_PLAN_INPUT_DUPLICATE',p=>{const n=p.nodes.find(n=>n.effect);n.inputs.push({...n.inputs[0]});}],
    ['TASK_PLAN_EDGE_INVALID',p=>p.nodes.find(n=>n.id==='application.assembly').outputs.pop()],
    ['TASK_PLAN_SELF_DEPENDENCY',p=>p.edges.push({...p.edges[0],target:p.edges[0].source})],
    ['TASK_PLAN_INPUT_UNBOUND',p=>p.edges.shift()],
    ['TASK_PLAN_CYCLE',p=>p.edges.push({...p.edges[1],target:p.edges[0].source})],
    ['TASK_PLAN_EFFECT_MISSING',p=>{const task=p.nodes.find(n=>n.effect);task.inputs=task.inputs.filter(i=>i.sourceNodeId!=='application.assembly');}],
  ]){
    const broken=structuredClone(plan);modify(broken);
    assert.ok(validateDevelopmentTaskPlan(broken).issues.some(i=>i.code===code),code);
  }
});

test('unanswered blocking decisions stay attached to matching source tasks and block overall delivery',()=>{
  const {spec}=collection();
  spec.model.questions.push({id:'question.price',text:'采用哪种价格？',sourceRefs:[csv.sourceId],blocking:true,answer:null});
  const plan=buildDevelopmentTaskPlan(taskFixture(spec));
  assert.ok(plan.gaps.some(g=>g.code==='TASK_PLAN_UNANSWERED_QUESTION' && g.message.includes('question.price')));
  assert.equal(plan.nodes.find(n=>n.id==='development.publication').status,'blocked');
  assert.equal(plan.nodes.find(n=>n.kind==='presentation-effect-check').status,'blocked');
  assert.equal(plan.nodes.find(n=>n.id==='planning.templates').status,'completed');
});

test('every new effect dependency has an inspectable origin, reason and version',()=>{
  const {plan}=attempt();
  const edges=plan.edges.filter(edge=>edge.target.startsWith('verify.effect.')||edge.source.startsWith('verify.effect.')||edge.artifactId.startsWith('artifact.effect.'));
  assert.ok(edges.length>2);
  assert.ok(edges.every(e=>e.basis?.sourceId && e.basis.version===1 && e.basis.reason));
  for(const family of ['artifact','stage','template','review'])assert.ok(edges.some(e=>e.basis.family===family));
});

function checker(run,options={}){
  return {id:'test.isolated.browser',sha256:'e'.repeat(64),kinds:[csv.kind,link.kind],environment:'desktop-browser.foreground',run,...options};
}
const observations={expectedHash:'9'.repeat(64),observedHash:'9'.repeat(64),evidenceHash:'7'.repeat(64)};

test('wrong environment, an occupied exclusive resource or an unobserved effect cannot issue a successful dispatch',async()=>{
  for(const [options,code] of [[{environment:'background-service'},'EFFECT_CHECK_REQUIRED'],
    [{exclusiveResource:'desktop-one'},'EFFECT_RESOURCE_BUSY'],[{},'EFFECT_OBSERVATION_FAILED']]){
    let saved;
    await assert.rejects(dispatchApplicationChecks({...attempt(),save:row=>{saved=row;},verify:()=>true,
      busyResources:['desktop-one'],effectCheckers:[checker(()=>({passed:true}),options)]}),{code:'APPLICATION_DISPATCH_'+code});
    assert.equal(saved.allowed,false);
  }
});

test('isolated checker routing records failed attempt, retry, exact inputs and rejects stale or altered receipts',async()=>{
  const input=attempt(),history=[];
  const run=async n=>dispatchApplicationChecks({...input,binding:{...input.binding,attempt:n},save:row=>history.push(structuredClone(row)),
    effectCheckers:[checker(({effect})=>{
      if(n===1 && effect.id===csv.id)throw new Error('interrupted');
      return observations;
    })],verify:()=>({testOnly:true})});
  await assert.rejects(run(1),{code:'APPLICATION_DISPATCH_EFFECT_OBSERVATION_FAILED'});
  assert.equal(history.at(-1).effectChecks.find(r=>r.effectId===csv.id).status,'failed');
  assert.equal(history.at(-1).effectChecks.find(r=>r.effectId===link.id).status,'passed');
  await run(2);
  const saved=history.at(-1);
  assert.ok(saved.effectChecks.every(row=>row.candidates.length===1 && row.selected.id==='test.isolated.browser' && row.status==='passed'));
  const binding={...input.binding,attempt:2};
  const accepted=publicationInputs(input.plan).map(item=>({...item,...binding,sha256:sha}));
  const decide=changes=>decidePublication({...input,binding,accepted,currentHash:()=>sha,verifiedEffectDispatch:saved,...changes});
  assert.equal(decide({}).allowed,true);
  assert.equal(decide({verifiedEffectDispatch:{...saved,attempt:1}}).allowed,false);
  assert.equal(decide({verifiedEffectDispatch:{...saved,effectChecks:saved.effectChecks.slice(1)}}).allowed,false);
  const altered=structuredClone(saved);altered.effectChecks[0].observedHash='0'.repeat(64);
  assert.equal(decide({verifiedEffectDispatch:altered}).allowed,false);
  assert.equal(decide({verifiedEffectDispatch:{...saved,developmentInputSha256:'0'.repeat(64)}}).allowed,false);
  assert.equal(decide({verifiedEffectDispatch:{...saved,files:[]}}).allowed,false);
  const other=accepted.map(item=>item.path.endsWith('public/app.js')?{...item,sha256:'0'.repeat(64)}:item);
  assert.equal(decide({accepted:other,currentHash:item=>other.find(x=>x.path===item.path).sha256}).allowed,false);
  assert.equal(decide({policy:false}).allowed,false);
});

test('the semantic plan displays only the independent observation for this run, input and exact application files',async()=>{
  const fixture=taskFixture(),input=attempt(fixture),{plan,binding}=input;
  let dispatch;
  await dispatchApplicationChecks({...input,save:r=>{dispatch=r;},verify:()=>true,effectCheckers:[checker(()=>observations)]});
  const {source}=plan;
  const {contract}=fixture.profile;
  const files=contract.package.files.map(path=>({path,sha256:sha,bytes:10}));
  const graph=buildDevelopmentTaskGraph(fixture);
  const executionEvidence={run:{source,id:binding.runId,status:'completed'},effectBinding:binding,verifiedEffectDispatch:dispatch,
    generated:{source,manifestHash:sha,files:graph.nodes.find(n=>n.kind==='implementation').outputs.map(({path})=>({path,sha256:sha,bytes:10}))},
    checks:{source,ok:true,reportHash:sha,checks:plan.nodes.filter(n=>n.kind==='binding-check').map(n=>({id:n.checkIds[0],level:'pass'}))},
    application:{source,profileHash:binding.profileHash,ok:true,bindingHash:sha,files,packageManifestHash:canonicalHash(files),
      certificate:{sha256:sha,bytes:1},suites:contract.verification.suites.map(s=>({...s,passed:true,resultHash:sha}))}};
  const project=(changes={})=>buildDevelopmentTaskPlan({...fixture,executionEvidence:{...executionEvidence,...changes}});
  const unverified=buildDevelopmentTaskGraph({...fixture,executionEvidence,observedEffects:dispatch.effectChecks});
  assert.equal(unverified.nodes.find(n=>n.kind==='checks').status,'pending');
  const verified=project();
  assert.equal(verified.planHash,plan.planHash);
  assert.equal(verified.nodes.find(n=>n.id==='development.checks').status,'completed');
  assert.equal(verified.nodes.find(n=>n.id==='development.publication').status,'pending');
  const row=verified.nodes.find(n=>n.effect?.id===csv.id);
  assert.equal(row.status,'completed');
  assert.equal(row.evidence[0].evidenceHash,observations.evidenceHash);
  assert.equal(row.evidence[0].attempt,1);
  assert.equal(row.evidence[0].runId,binding.runId);
  for(const change of [{effectBinding:{...binding,attempt:2}},{run:{source,id:'other'}},{verifiedEffectDispatch:null},
      {application:{...executionEvidence.application,files:[]}}]){
    const stale=project(change);
    assert.equal(stale.nodes.find(n=>n.id==='development.checks').status,'pending');
    assert.ok(stale.nodes.filter(n=>n.effect).every(n=>n.evidence.length===0));
  }
});

test('checkers receive the CSV rate rule, can run concurrently and serialize only a shared exclusive desktop',async()=>{
  const input=attempt(taskFixture(collection(memberPrice).spec));
  for(const exclusiveResource of [undefined,'desktop-a']){
    let active=0,peak=0,saved;
    const seen=[];
    const capability=checker(async ({effect,derivedEffects})=>{
      seen.push({kind:effect.kind,derivedEffects});active++;peak=Math.max(active,peak);
      await new Promise(resolve=>setImmediate(resolve));active--;
      return observations;
    },{exclusiveResource,kinds:[csv.kind,link.kind,'derive.rate']});
    await dispatchApplicationChecks({...input,save:r=>{saved=r;},verify:()=>true,effectCheckers:[capability]});
    assert.equal(peak,exclusiveResource?1:3);
    assert.deepEqual(seen.find(r=>r.kind===csv.kind).derivedEffects?.map(e=>e.rate),[memberPrice]);
    assert.deepEqual(seen.find(r=>r.kind===link.kind).derivedEffects,[]);
    assert.ok(saved.effectChecks.every(r=>r.basis.family==='capability' && r.basis.version===1 && r.basis.reason && r.basis.sourceId));
  }
});

test('a foreground timer capability cannot certify a task required to continue after closing the page',async()=>{
  // Exercise environment matching directly, without extending the working effect vocabulary.
  const tasks=['desktop-browser.foreground','background-service'].map((environment,i)=>({id:`timer.${i}`,
    effect:{id:`timer.${i}`,kind:'timer',environment,sourceId:'synthetic-timer',version:1}}));
  const errors=[];
  const rows=await checkPresentationEffects({tasks,files:[],binding:{},busyResources:[],reject:code=>errors.push(code),
    checkers:[checker(()=>observations,{kinds:['timer']})]});
  assert.deepEqual(rows.map(r=>r.status),['passed','blocked']);
  assert.deepEqual(errors,['EFFECT_CHECK_REQUIRED']);
});
