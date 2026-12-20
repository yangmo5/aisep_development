import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {taskFixture,collection,memberPrice} from './effect-handoff-fixture.mjs';
import {buildApplicationScaffold} from '../server/harness/application-scaffold-seeder.mjs';
import {registeredDesktopChecks} from '../server/core/desktop-effect-checks.mjs';
import {resolveBrowserPath} from '../server/engine2/browser.mjs';
import {buildDevelopmentTaskPlan} from '../server/engine2/development-task-plan.mjs';
import {dispatchApplicationChecks} from '../server/engine2/application-check-dispatch.mjs';
import {verifiedEffectRows} from '../server/engine2/presentation-effect-evidence.mjs';
import {saveApplicationDispatch,verifiedDispatchForPublication,sha256} from '../server/core/publication-record.mjs';

import {normalizeCollection,compileCollection} from '../server/core/collection-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {materializeCandidate} from '../server/requirements/space/materialize.mjs';
import {directPresentationBinding} from '../server/requirements/space/hci/direct-release-compiler.mjs';

function setup(t,spec){
  const root=createTempDir('effect-host-');
  t.after(()=>removeTempDir(root));
  const fixture=taskFixture(spec),plan=buildDevelopmentTaskPlan(fixture),scaffold=buildApplicationScaffold(fixture);
  const files=scaffold.files.filter(f=>f.path.startsWith('application/')).map(f=>{
    const target=path.join(root,f.path);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,f.bytes);
    return {path:f.path,sha256:sha256(f.bytes)};
  });
  const binding={projectId:'synthetic',runId:'run-1',attempt:1,planHash:plan.planHash,inputHash:plan.source.inputHash,
    developmentInputSha256:'e'.repeat(64),profileHash:fixture.profile.profileHash};
  const run={id:binding.runId,executor:'studio',rdl:{developmentInputHash:binding.developmentInputSha256}};
  const store={runDir:()=>root,readRun:()=>run,updateRun:(_p,_r,data)=>Object.assign(run,data)};
  const register=()=>registeredDesktopChecks({...fixture,packageDirectory:path.join(root,'application')});
  let pin;
  async function check(){
    await dispatchApplicationChecks({plan,binding,files,currentFiles:files,gates:true,policy:true,resources:true,
      registered:fixture.profile.contract.verification.suites,effectCheckers:register(),
      save:row=>{pin=saveApplicationDispatch(store,row);},verify:()=>({testOnly:true})});
    const dispatch=verifiedDispatchForPublication({...binding,store,plan,pin,inputSha256:binding.developmentInputSha256});
    const rows=verifiedEffectRows(plan,binding,dispatch,files);
    assert.equal(rows.length,fixture.developmentInput.presentationEffects.length);
    for(const row of rows){assert.equal(row.selected.id,'aisep.desktop.collection');assert.ok(row.observation);}
    assert.ok(fs.existsSync(path.join(root,'publication','attempt-1','application-dispatch.json')));
    return rows;
  }
  return {root,register,check};
}
const desktop={skip:!resolveBrowserPath() && 'Desktop Chromium is unavailable',timeout:45000};
test('registered host checks actual URL, downloaded file and derived price with a fresh SQLite application',desktop,async t=>{
  const {check}=setup(t,collection({...memberPrice,rounding:'nearest'}).spec);
  const rows=await check();assert.equal(rows.length,3);
});
test('registered host tests original numeric scale when export was never requested',desktop,async t=>{
  const {check}=setup(t,collection(undefined,{withCsv:false,scale:6}).spec);
  const rows=await check();assert.equal(rows.length,1);
});
test('unrecognised editable application files cannot select or impersonate the built-in desktop check',desktop,t=>{
  const {root,register}=setup(t,collection().spec);
  assert.equal(register().length,1);
  fs.appendFileSync(path.join(root,'application','public','app.js'),'\n// changed');
  assert.deepEqual(register(),[]);
});

const interactions=[
  ['preview.color','颜料清单，输入色号就能看到颜色。',['色号']],
  ['preview.markdown','读书笔记，Markdown 实时预览。',['标题','正文']],
  ['reveal.card','复习工具，点卡片翻面看答案。',['正面','答案']],
  ['plot.location','在地图上看每个景点。',['名称','纬度','经度']],
  ['download.srt','手工编辑字幕，导出 SRT。',['开始时间','结束时间','字幕内容']],
];
function interactionSpec(text,labels){
  const plan=normalizeCollection({title:'小工具',record:'项目',fields:labels.map(label=>({label,kind:'text'})),states:[],edit:true,remove:false},text);
  const {space}=compileDraft(compileCollection(text,plan));
  const {specification:spec}=materializeCandidate(space,{});
  spec.presentationBindings=[...spec.model.actions.map(operation=>directPresentationBinding({kind:'command',operation})),
    ...spec.queryModule.queries.map(operation=>directPresentationBinding({kind:'query',operation}))];
  return spec;
}
for(const [kind,text,labels] of interactions)test(`the formal ${kind} collection still provides its actual interaction after reload`,desktop,async t=>{
  const spec=interactionSpec(text,labels);
  const [effect]=taskFixture(spec).developmentInput.presentationEffects;
  assert.equal(effect.kind,kind);assert.equal(effect.templateSupported,true);
  const {check}=setup(t,spec);
  const [row]=await check();assert.equal(row.effectId,effect.id);
  assert.deepEqual(row.observation.actual,row.observation.expected);
});

test('a field notebook combines coordinates, live swatches and an exact CSV on the same row',desktop,async t=>{
  const spec=interactionSpec('为采集点登记名称和坐标，在地图上看位置，输入色号实时预览，导出 CSV。',['名称','纬度','经度','色号']);
  const rows=await setup(t,spec).check();
  assert.deepEqual(rows.map(r=>r.effectId).sort(),['effect.download.csv','effect.plot.location','effect.preview.color']);
});
