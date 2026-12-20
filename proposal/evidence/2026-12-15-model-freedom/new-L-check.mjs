// Read-only verification: node new-L-check.mjs --verify
// First run only: dot-source aisep-freedom.ps1, import this module & old-check.mjs in Node,
// use launch() from common.mjs, x=await start(browser,'L','new'), then inspect the actual form.
// The observed build has no input for an exhibit hall name. No command can substitute for that name.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {read,file,sha,locked,plan} from './common.mjs';
import {ready,button,click,type,reload,readGrid,enterRow,roles,snap,firstVerdict,finishTrial,selectTrialRole,verifyEvidence} from './old-check.mjs';
const hash=p=>sha(fs.readFileSync(p));
const refs={
  linked:'code/agent-v1/server/requirements/space/hci/linked-records.mjs',
  bindings:'code/agent-v1/server/requirements/space/hci/relation-bindings.mjs',
  detail:'code/agent-v1/ui/studio/linked-records.js',
  grid:'code/agent-v1/ui/studio/business-prototype.js'
};
const fields=items=>items.map(f=>({id:f.id,type:f.valueType.kind}));
export async function inspectSchema(arm){
  assert.ok(['new','old'].includes(arm));
  const first=read(arm+'-L-first.json');assert.equal(first.locked,locked);
  const project=`code/${first.dataDir}/projects/${first.id}/dsl/requirement-space/space.json`;
  const full=file('../../../'+project),space=JSON.parse(fs.readFileSync(full,'utf8')),m=space.base.model;
  const base=arm==='old'?process.env.AISEP_OLD_ROOT:file('../../..');
  const sources=Object.fromEntries(Object.entries(refs).map(([k,p])=>[k,{path:p,sha256:hash(path.join(base,p))}]));
  const {planLinkedRecords}=await import(pathToFileURL(path.join(base,refs.linked)).href);
  // Structural replay uses only the persisted declarations. No candidate edits or generated code execution.
  assert.equal(space.holes.length,0);assert.equal(space.fragments.length,0);
  const plans=planLinkedRecords({model:m,queryModule:{queries:m.queries}},space);
  const actions=m.actions.map(a=>({id:a.id,inputFields:fields(a.inputFields),allowedRoles:a.allowedRoles,
    guard:a.guard,writes:a.effects.map(e=>({field:e.fieldId,values:e.value.right?.items?.[0]?.fields}))}));
  return {arm,id:first.id,schema:space.schema,revision:space.revision,project,sha256:hash(full),sources,
    tables:m.entities.flatMap(e=>e.fields.map(f=>({id:f.id,fields:fields(f.valueType.elementType.fields)}))),
    actions,queries:m.queries.map(q=>({id:q.id,inputFields:fields(q.inputFields),source:q.source.id,businessKey:q.businessKey??null,
      projected:Object.keys(q.projection.fields),predicate:q.predicate,allowedRoles:q.allowedRoles})),
    baseAcceptanceCount:m.acceptance.length,trajectories:space.trajectories.map(t=>({id:t.id,steps:t.steps.map(s=>({kind:s.kind,action:s.actionId,query:s.queryId,expect:s.expect?.status}))})),
    plannerReplay:plans,plannerInput:'Read-only r2 base.model + queryModule.queries from base.model.queries and original trajectories. No holes or fragments.',
    explanation:arm==='new'?'展位只有自增整数，登记动作无输入。两个查询均未声明 businessKey。无键分支只尝试同表层级，此处作品来自另一张表，关联计划为空。':
      '展位查询声明了 boothId 键。登记作品的动作绑定到展位，但无键作品查询带一个 boothId 参数，不能进入只接受无参数查询的 scopedRelations，related 为空。'};
}
export async function writeSchema(){
  const name='new-L-check-schema.json';
  const doc={case:'L',locked,original:plan.cases.L.input,acceptance:plan.cases.L.test,
    new:await inspectSchema('new'),old:await inspectSchema('old'),
    references:['linked-records.mjs:21-28,70-76,112-128','relation-bindings.mjs:49-57,70-82','linked-records.js:35-43,207-223','business-prototype.js:1008-1015'],
    limits:'结构回放用来解释浏览器结果。两版各两条轨迹共五个动作，没有查询步骤。不能以动作通过代替点击验收。'};
  fs.writeFileSync(file(name),JSON.stringify(doc,null,2)+'\n',{flag:'wx'});
  return {file:name,sha256:hash(file(name)),revision:doc.new.revision,boothFields:doc.new.tables[0].fields,boothInputs:doc.new.actions[0].inputFields,
    keys:doc.new.queries.map(q=>[q.id,q.businessKey]),plans:doc.new.plannerReplay,oldPlans:doc.old.plannerReplay,
    scenarioSteps:doc.new.trajectories.flatMap(t=>t.steps).map(s=>s.kind)};
}
export async function summarizeNewL(x,{jq1,jq2,jbooths,jr1,jr2,schema}){
  const r=x.record;assert.equal(r.arm,'new');assert.equal(r.key,'L');assert.equal(r.corePassed,false);
  const txt=step=>r.steps.find(s=>s.step===step).text;
  const checks=[];const check=(test,pass,observed,scope='core')=>checks.push({test,pass,observed,scope});
  const takeTitles=text=>text.match(/[春夏秋]/gu)??[];
  check('填写展位名称东厅和西厅',schema.boothInputs.length>0&&r.entries.slice(0,2).every((e,i)=>e.values.includes(['东厅','西厅'][i])),
    {inputs:schema.boothInputs,message:txt('booth-form').split('\n').find(v=>v.includes('无需输入')),storedNames:[]});
  check('登记作品关联到两个命名展位',false,'未能命名，自动生成的编号仅用于补充诊断');
  for(const stage of ['before-reload','after-reload'])for(const id of [1,2]){
    const label=`${stage}-${id}`, expected=id===1?['春','夏']:['秋'];
    const overview=takeTitles(txt(label)),details=takeTitles(txt(label+'-details'));
    const cell=stage==='after-reload'?takeTitles(txt(label+'-cell')):undefined;
    check(`${stage} 打开编号 ${id} 可见对应作品`,expected.length===overview.length&&expected.every(t=>overview.includes(t)),{expected,overview,details,cell},'diagnostic');
  }
  const normalize=grid=>grid.rows.map(row=>row.slice(0,2));
  const rows=[normalize(jq1),normalize(jq2)];
  check('输入编号查询各自作品',JSON.stringify(rows)===JSON.stringify([[['1','春'],['1','夏']],[['2','秋']]]),rows,'diagnostic');
  const rejected=r.requests.filter(q=>q.kind==='command'&&q.outcome==='denied'&&q.role===null).map(q=>q.action);
  check('未分配角色登记作品和展位均遭拒绝',rejected.length===2&&['work','booth'].every(k=>txt(`no-role-${k}-result`).includes('ROLE_DENIED')),rejected,'diagnostic');
  const after=[normalize(jr1),normalize(jr2)];
  check('拒绝后切回主办方刷新再查，未新增展位或作品',JSON.stringify(after)===JSON.stringify(rows)&&jbooths.rows.length===2,{booths:jbooths,works:after},'diagnostic');
  r.schemaEvidence=schema;r.checks=checks;r.permissionScope='原话未规定角色。额外实测原型内置主办方与未分配角色，按两种身份分别点击相同登记操作，仅作诊断。';
  r.temporaryIssue='较早启动的 Node 进程缓存了更新前的 model-policy.mjs，首次动态导入新服务时缺少 checkCancellation，未启动页面或提交操作。新进程复核副本与首轮完全一致后启动。';
  r.supplement={automaticBoothIds:[1,2],notAliasesForHallNames:true,linkedRecordsSeen:r.requests.some(o=>o.linked),
    directQueryOnly:true,postReloadManualQueries:[jq1,jq2],denials:rejected,postDenialManualQueries:[jr1,jr2]};
  r.failures.push('自动编号仅用于诊断。点击列表编号无跳转，点打开后 Overview 和 Details 只显示 Booth key。刷新前后均未显示作品。');
  r.summary='首轮失败。不能填写展位名，点击编号或打开详情未显示作品。手输 1、2 查询返回春夏和秋。未提交变更。';
  r.change={attempted:false,reason:'首轮无法登记指定展位名，点击查看对应作品也失败。'};
  x.save(); await finishTrial(x);
}
// Browser steps for the captured numeric-only variant. Fail closed if a different form is displayed.
// These diagnostics follow the core failure and can never make a numbered booth count as a named one.
export async function diagnoseNumericBooths(x){
  assert.equal(x.record.arm,'new');assert.equal(x.key,'L');assert.equal(x.record.steps.length,1);
  const list='List registered booths',works='List works for selected booth';
  const reg='Register participating work for booth',create='Register book fair booth';
  const nav=label=>click(x,x.root.getByRole('navigation').getByRole('button',{name:label,exact:true}));
  const go=label=>click(x,button(x,label)), main=x.root.getByRole('main');
  const role=await roles(x);assert.equal(role.selected,'Book fair organizer');
  await nav(create);await snap(x,'booth-form');
  assert.equal(await main.locator('input:visible,textarea:visible,select:visible').count(),0,'Named variant: use the named-hall test instead');
  assert.match(await main.innerText(),/此操作无需输入参数/);
  firstVerdict(x,false,'展位列表只有 Booth key。登记展位页提示“此操作无需输入参数。”，0 个业务输入框，无法登记东厅、西厅。以下自动编号操作只用于定位点击和查询，首轮已失败，不触发变更。');
  for(const id of [1,2])await enterRow(x,[],`diagnostic-booth-${id}`);
  await nav(list);await snap(x,'diagnostic-list');
  assert.deepEqual((await readGrid(x)).rows.map(row=>row[0]),['1','2']);
  await nav(reg);
  for(const [id,title,step] of [['1','春','spring'],['1','夏','summer'],['2','秋','autumn']])await enterRow(x,[id,title],'diagnostic-'+step);
  await nav(list);
  for(const stage of ['before-reload','after-reload']){
    if(stage==='after-reload'){await reload(x);await snap(x,stage+'-list')}
    for(const id of [1,2]){
      const name=stage+'-'+id;
      if(stage==='after-reload'){
        await click(x,main.getByRole('cell',{name:String(id),exact:true}));await snap(x,name+'-cell');
      }
      await go(`查看第 ${id} 条记录`);await snap(x,name);
      await click(x,main.getByRole('tab',{name:'Details',exact:true}));await snap(x,name+'-details');
      await go('← '+list);
    }
    if(stage==='before-reload')await snap(x,stage+'-list');
  }
  async function manual(postDenial){
    await nav(works);await go('查看记录');if(!postDenial)await snap(x,'manual-query-form');
    const grids=[];
    for(const id of [1,2]){
      if(id===2)await go('刷新');
      await type(x,main.getByRole('spinbutton',{name:'Booth Id'}),String(id));
      if(!postDenial)await snap(x,`manual-query-${id}-input`);
      await go('查看记录');await snap(x,(postDenial?'post-denial-':'manual-query-')+id+'-result');grids.push(await readGrid(x));
    }
    return grids;
  }
  const [jq1,jq2]=await manual(false);
  await nav(list);await selectTrialRole(x,'未分配角色');await snap(x,'no-role');
  await nav(create);await snap(x,'no-role-register-booth');await nav(reg);await snap(x,'no-role-register-work');
  assert.equal(await main.getByRole('spinbutton').inputValue(),'2');assert.equal(await main.getByRole('textbox').inputValue(),'秋');
  for(const item of ['work','booth']){
    if(item==='booth')await nav(create);
    await click(x,main.locator('button[type=submit]'));await x.page.waitForTimeout(255);await ready(x);
    const text=await snap(x,`no-role-${item}-result`);assert.match(text,/ROLE_DENIED/);
  }
  await roles(x);await selectTrialRole(x,'Book fair organizer');await nav(list);await reload(x);
  await snap(x,'post-denial-list');const jbooths=await readGrid(x);const [jr1,jr2]=await manual(true);
  return {jq1,jq2,jbooths,jr1,jr2};
}
export function verifyNewL(){
  const result=verifyEvidence('new','L'),r=read('new-L-check.json');
  assert.equal(hash(file('new-L-check-schema.json')),r.schemaEvidence.sha256);
  const schema=read('new-L-check-schema.json');assert.equal(schema.locked,locked);
  for(const a of [schema.old,schema.new]){
    assert.equal(hash(file('../../../'+a.project)),a.sha256);
    assert.equal(a.revision,2);assert.equal(a.trajectories.length,2);
    assert.deepEqual(a.trajectories.flatMap(t=>t.steps).map(s=>s.kind),Array(5).fill('action'));
  }
  assert.deepEqual(schema.new.tables[0].fields,[{id:'boothId',type:'integer'}]);
  assert.deepEqual(schema.new.actions[0].inputFields,[]);
  assert.deepEqual(schema.new.queries.map(q=>q.businessKey),[null,null]);
  assert.deepEqual(schema.new.plannerReplay,[]);assert.equal(schema.old.plannerReplay.length,1);
  assert.deepEqual(schema.old.plannerReplay[0].related,[]);assert.equal(schema.old.plannerReplay[0].links.length,1);
  assert.ok(r.requests.every(o=>o.linked===false));
  assert.equal(r.checks.length,9);assert.deepEqual(r.checks.map(c=>c.pass),[false,false,false,false,false,false,true,true,true]);
  assert.deepEqual(r.entries.map(e=>e.values),[[],[],['1','春'],['1','夏'],['2','秋']]);
  assert.equal(r.requests.filter(req=>req.outcome==='denied'&&req.role===null).length,2);
  const queries=r.requests.filter(req=>req.action==='query.boothWorks');assert.equal(queries.length,4);
  assert.ok(queries.every(q=>q.at>r.steps.find(s=>s.step==='after-reload-2-details').at));
  assert.deepEqual(r.supplement.postReloadManualQueries,r.supplement.postDenialManualQueries);
  assert.deepEqual(r.supplement.postReloadManualQueries.map(g=>g.rows.map(row=>row.slice(0,2))),[[['1','春'],['1','夏']],[['2','秋']]]);
  return {...result,linkedRecordsSeen:r.supplement.linkedRecordsSeen,permissionDenials:r.supplement.denials.length};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  assert.equal(process.argv[2],'--verify','Read-only usage: node new-L-check.mjs --verify');console.log(verifyNewL());
}
