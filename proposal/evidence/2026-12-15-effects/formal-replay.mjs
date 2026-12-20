// Run the checked-in template and host against public model outputs. The profile
// and run identity are synthetic. Never operate the real Studio approval flow.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {changeRate} from '../../../code/agent-v1/server/core/rate-change.mjs';
import {readPrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {readSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {materializeCandidate} from '../../../code/agent-v1/server/requirements/space/materialize.mjs';
import {directPresentationBinding} from '../../../code/agent-v1/server/requirements/space/hci/direct-release-compiler.mjs';
import {taskFixture} from '../../../code/agent-v1/tests/effect-handoff-fixture.mjs';
import {buildApplicationScaffold} from '../../../code/agent-v1/server/harness/application-scaffold-seeder.mjs';
import {registeredDesktopChecks} from '../../../code/agent-v1/server/core/desktop-effect-checks.mjs';
import {sha256} from '../../../code/agent-v1/server/core/publication-record.mjs';
import {buildDevelopmentTaskPlan} from '../../../code/agent-v1/server/engine2/development-task-plan.mjs';
import {dispatchApplicationChecks} from '../../../code/agent-v1/server/engine2/application-check-dispatch.mjs';
import {verifiedEffectRows} from '../../../code/agent-v1/server/engine2/presentation-effect-evidence.mjs';
const target=process.argv[2]?path.resolve(process.argv[2]):fs.mkdtempSync(path.join(os.tmpdir(),'aisep-project-check-'));
fs.mkdirSync(target,{recursive:true});console.log(target);
const archive=import.meta.dirname;
for(const key of process.argv[3]??'BEFIKNQX'){
  const file=path.join(target,key+'.json');assert.ok(!fs.existsSync(file));
  const original=JSON.parse(fs.readFileSync(path.join(archive,(key==='E'?'fixed':'trial')+'-'+key+'.json')));
  assert.equal(original.status,'prototype');assert.match(original.id,/^p_\d+_[a-f0-9]+$/u);
  assert.match(original.dataDir,/^data\/studio-effects-[a-z]+-[A-Z]$/u);
  const source=path.resolve(archive,'../../../code',original.dataDir,'projects',original.id);
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-fixture-'));
  const row={key,project:original.id,input:original.input,source:'live model, archived project',environment:'synthetic engineering identity, isolated browser and SQLite',humanApprovals:0,publications:0,modelCalls:0};
  try{
    const project=path.join(root,'copy');
    fs.cpSync(source,project,{recursive:true,filter:entry=>!fs.lstatSync(entry).isSymbolicLink()&&!path.basename(entry).startsWith('.env')});
    if(process.argv.includes('--change')){
      assert.ok('QX'.includes(key));
      const text=key==='Q'?'再加一列会员价，按原价九折，导出也带上。':JSON.parse(fs.readFileSync(path.join(archive,'compound.json'))).change;
      const {working:{hash,revision}}=readPrototypeTrial(project),working={hash,revision};
      const {receipt}=changeRate(project,{mode:'preview',text,working});
      const update=changeRate(project,{mode:'adopt',text,working,receipt,requestId:'test.isolated.'+key});
      row.simulatedChange={text,before:revision,after:update.revision};
    }
    const {space}=readSpaceRecord(project);
    const {specification:spec}=materializeCandidate(space,{});
    spec.presentationBindings=[...spec.model.actions.map(operation=>directPresentationBinding({kind:'command',operation})),
      ...spec.queryModule.queries.map(operation=>directPresentationBinding({kind:'query',operation}))];
    const fixture=taskFixture(spec),plan=buildDevelopmentTaskPlan(fixture),scaffold=buildApplicationScaffold(fixture);
    row.effects=fixture.developmentInput.presentationEffects.map(e=>e.kind);assert.ok(row.effects.length);assert.ok(scaffold.prefilled);
    const files=scaffold.files.filter(f=>f.path.startsWith('application/')).map(f=>{
      const target=path.resolve(root,f.path);assert.ok(target.startsWith(root+path.sep));
      fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,f.bytes,{flag:'wx'});
      return {path:f.path,sha256:sha256(f.bytes)};
    });
    const effectCheckers=registeredDesktopChecks({...fixture,packageDirectory:path.join(root,'application')});
    const binding={projectId:'technical-'+key,runId:'dry-run',attempt:1,planHash:plan.planHash,inputHash:plan.source.inputHash,
      developmentInputSha256:sha256(JSON.stringify(fixture.developmentInput)),profileHash:fixture.profile.profileHash};
    await dispatchApplicationChecks({plan,binding,files,currentFiles:files,registered:fixture.profile.contract.verification.suites,
      effectCheckers,gates:true,policy:true,resources:true,save:result=>{row.dispatch=result;},verify:()=>({testOnly:true})});
    const checked=verifiedEffectRows(plan,binding,row.dispatch,files);
    assert.deepEqual(checked.map(c=>c.effectId).sort(),fixture.developmentInput.presentationEffects.map(e=>e.id).sort());row.ok=true;
  }catch(e){row.ok=false;row.error=e.message;process.exitCode=1;}
  finally{
    fs.writeFileSync(file,JSON.stringify(row,null,2)+'\n');console.log(key,row.ok,row.effects,row.error??'');
    if(path.dirname(root)===path.resolve(os.tmpdir()) && path.basename(root).startsWith('aisep-fixture-'))fs.rmSync(root,{recursive:true,force:true});
  }
}
