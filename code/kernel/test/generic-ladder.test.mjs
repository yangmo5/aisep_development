import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { bind } from '../ladder/bind.mjs';
import { checkOperation, verify, unionReads } from '../ladder/checks.mjs';
import { topicLevels } from '../ladder/format.mjs';
import { tempFile } from './database.mjs';

const source = [{ id:'request', text:'Create and inspect records.' }];
const contract = {
  version:'rdl-k/1', roles:['member','observer'], sources:source,
  entities:[
    { id:'item', fields:[
      { id:'label', type:'text', required:true },
      { id:'qty', type:'integer', required:true },
      { id:'state', type:'enum', values:['open','closed'], required:true },
      { id:'at', type:'time', required:true },
    ] },
    { id:'audit', fields:[{ id:'note', type:'text', required:true }] },
  ],
  commands:[
    { id:'addItem', sources:['request'], roles:['member'], input:[
      { id:'label', type:'text', required:true }, { id:'qty', type:'integer', required:true },
      { id:'state', type:'enum', values:['open','closed'], required:true },
    ], guard:true, effects:[{op:'insert',entity:'item',set:{label:['input','label'],qty:['input','qty'],state:['input','state'],at:['now']}}], modifies:['item.label','item.qty','item.state','item.at'], ensures:[] },
    { id:'addAudit', sources:['request'], roles:['member'], input:[{id:'note',type:'text',required:true}], guard:true,
      effects:[{op:'insert',entity:'audit',set:{note:['input','note']}}], modifies:['audit.note'], ensures:[] },
  ],
  queries:[
    { id:'items', sources:['request'], roles:['member','observer'], entity:'item', where:true, fields:['_id','label','qty','state','at'] },
    { id:'itemsMemberOnly', sources:['request'], roles:['member'], entity:'item', where:true, fields:['_id','label'] },
    { id:'audits', sources:['request'], roles:['member','observer'], entity:'audit', where:true, fields:['_id','note'] },
  ],
  invariants:[], scenarios:[], gaps:[],
};
const level = {
  id:'L0', say:'Create records.', answer:'Use the fields exactly.', mustAsk:[],
  actors:{a:{desc:'Member'},b:{desc:'Observer'},x:{desc:'Outsider',outside:true}},
  checks:[
    {clock:'2027-03-01T09:00:00Z'},
    {by:'a',do:'新增',input:{名称:'alpha',数量:2,状态:'开始'},save:'one'},
    {by:'a',do:'备注',input:{说明:'created'},save:'log'},
    {clock:'2027-03-01T10:00:00Z'}, {reopen:true},
    {by:'a',do:'新增',input:{名称:'beta',数量:5,状态:'结束'},save:'two'},
    {by:'b',list:'物品',expect:['two','one']}, {by:'b',list:'日志',expect:['log']},
    {by:'b',read:'one',fields:{名称:'alpha',数量:2,状态:'开始',时间:'2027-03-01T09:00:00Z'}},
    {by:'b',read:'two',fields:{时间:'2027-03-01T10:00:00Z'}},
    {by:'b',read:'log',fields:{说明:'created'}}, {by:'b',detail:'log',visible:true},
    {by:'b',count:'物品',value:2}, {by:'b',sum:{of:'物品',field:'数量'},value:7},
    {by:'b',do:'备注',input:{说明:'wrong role'},reject:'only members'},
    {by:'a',do:'新增',input:{名称:'bad',数量:'2',状态:'开始'},reject:'integer required',codes:['TYPE']},
    {by:'x',list:'物品',expect:[]}, {by:'x',detail:'log',visible:false},
  ],
  browser:{by:'a',do:'新增',input:{名称:'test',数量:1,状态:'开始'}},
};
const mapping = {
  roles:{a:'member',b:'observer',x:null}, entities:{物品:'item',日志:'audit'},
  actions:{新增:{id:'addItem',inputs:{名称:'label',数量:'qty',状态:'state'}},备注:{id:'addAudit',inputs:{说明:'note'}}},
  queries:[{id:'items',fields:{名称:'label',数量:'qty',状态:'state',时间:'at'}},
    {id:'itemsMemberOnly',fields:{名称:'label'}}, {id:'audits',fields:{说明:'note'}}],
  enums:{item:{state:{开始:'open',结束:'closed'}}}, button:'Add', ambiguous:[],
};
const bindTo = (response = mapping, candidate=level) => bind({ask:async()=>JSON.stringify(response), level:candidate, contract, controls:['Add']});

test('the authoring brief accepts empty change answers, hides notes and derives a desktop action', () => {
  const {browser,id,...topic}=level;
  const [first, next]=topicLevels({...topic,id:'X01',category:'A',notes:'never forwarded',
    change:{say:'Raise the limit',answer:'',checks:[{by:'b',count:'物品',value:2}]}});
  assert.equal(first.notes,undefined);
  assert.equal(next.answer,'');
  assert.equal(first.browser.do,'新增');
  assert.equal(next.say,'Raise the limit');
  assert.equal(next.change,true);
  for(const bad of [[],[{bogus:true}],[{clock:'2026-02-30T00:00:00Z'}],[{by:'b',count:'物品',value:'1'}],
    [{by:'b',list:'物品',expect:[],count:'物品',value:0}], [{by:'b',detail:'missing',visible:false}]]) {
    assert.throws(()=>topicLevels({...topic,checks:bad,change:{say:'modify',answer:'',checks:bad}}));
  }
});

test('two entities can both use id 1, times advance across reopen, and fields and aggregates are exact', async t => {
  const dir=dirname(tempFile(t)), binding=await bindTo();
  const result=verify({dir,level,contract,binding});
  const checks=JSON.parse(readFileSync(join(dir,'checks.json')));
  assert.deepEqual(checks.filter(r=>!r.passed),[]);
  assert.equal(result.passed,level.checks.length);
  assert.deepEqual(checks.filter(r=>r.step.reject).map(r=>[r.actual.code,r.unchanged]),[['ROLE',true],['TYPE',true]]);
});

test('wrong object with the same id, wrong types, counts, totals and partial field mismatches fail', async t=>{
  const dir=dirname(tempFile(t)), binding=await bindTo();
  const errors=[{list:'日志',expect:['one']},{read:'one',fields:{名称:'beta'}},{read:'one',fields:{数量:'2'}},
    {read:'one',fields:{状态:'结束'}},{read:'one',fields:{时间:'2027-03-01T10:00:00Z'}},
    {count:'物品',value:0},{sum:{of:'物品',field:'数量'},value:2}];
  verify({dir,level:{...level,checks:[...level.checks,...errors.map(step=>({by:'b',...step}))]},contract,binding});
  const rows=JSON.parse(readFileSync(join(dir,'checks.json')));
  assert.ok(rows.slice(-errors.length).every(r=>!r.passed));
});

test('binding rejects ambiguous, missing, conflicting and cross-entity names, targets and fields',async()=>{
  for(const breakIt of [m=>m.entities.物品=['item','audit'],m=>m.entities.日志='item',m=>delete m.entities.日志,
    m=>m.actions.新增.inputs.名称=['qty','label'],m=>m.actions.新增.inputs.数量='label',m=>delete m.actions.新增.inputs.名称,
    m=>m.actions.备注.id='addItem',m=>m.queries.push(m.queries[0]),m=>delete m.queries[0].fields.时间,
    m=>m.queries[1].fields.名称='qty',m=>m.queries[2].fields.说明='label',m=>m.ambiguous=['unknown'],
    m=>m.enums.item.state.开始='closed',m=>m.roles.b=null,m=>m.actions.备注.target='note']) {
    const bad=structuredClone(mapping);breakIt(bad);
    await assert.rejects(bindTo(bad),{code:'BINDING_INVALID'}, String(breakIt));
  }
});

test('a refusal cannot hide a write to another business table',async t=>{
  const filename=tempFile(t), binding=await bindTo();
  const {openKernel}=await import('../runtime/runtime.mjs');
  using db=openKernel(contract,{filename});
  const kernel={command(){db.command('addAudit',binding.actors.a,{note:'leak'});return {status:'denied',code:'ROLE'};}};
  const result=checkOperation({kernel,binding,filename,saved:new Map()},level.checks[14]);
  assert.equal(result.unchanged,false);
  assert.equal(result.passed,false);
});

test('overlapping projections merge fields by id and conflicting values never silently win',()=>{
  const queries=[{fields:{数量:'qty'}},{fields:{名称:'title',数量:'qty'}}];
  const responses=[{status:'ok',rows:[{_id:1,qty:3}]},{status:'ok',rows:[{_id:1,title:'x',qty:3}]}];
  assert.deepEqual(unionReads(queries.toReversed(),responses.toReversed()).rows,[{id:1,数量:3,名称:'x'}]);
  responses[1].rows[0].qty=4;
  assert.notEqual(unionReads(queries,responses).status,'ok');
});


test('a change preserves both entities, record aliases and the injected clock across adoption',async t=>{
  const {beginChange}=await import('../ladder/change-checks.mjs');
  const dir=dirname(tempFile(t)), binding=await bindTo();
  const prior={dir,level,contract,binding,saved:new Map()};
  assert.equal(verify(prior).passed,18);
  const next=structuredClone(contract);
  next.commands[0].guard=['gt',['input','qty'],0];
  const stage={id:'L1',change:true,actors:level.actors,checks:[
    {by:'b',read:'log',fields:{说明:'created'}}, {by:'b',count:'物品',value:2},
    {by:'a',do:'新增',input:{名称:'zero',数量:0,状态:'开始'},reject:'positive only',codes:['GUARD']},
    {by:'a',do:'新增',input:{名称:'next',数量:3,状态:'开始'},save:'third'},
    {by:'b',read:'third',fields:{时间:'2027-03-01T10:00:00Z'}},
  ]};
  const folder=join(dir,'change');mkdirSync(folder);
  const change=beginChange({dir:folder,level:stage,prior});
  const context={dir:folder,level:stage,contract:next,binding,saved:new Map()};
  assert.deepEqual(change.verify(context),{passed:5,total:5});
  assert.equal(context.saved.get('third').id,3);
  assert.equal(prior.saved.has('third'),false);
});

test('duplicate JSON keys must not silently override a field binding',async()=>{
  const text=JSON.stringify(mapping).replace('"名称":"label"','"名称":"qty","名称":"label"');
  await assert.rejects(bind({ask:async()=>text, level, contract, controls:['Add']}),{code:'BINDING_INVALID'});
});

test('only identities with read checks require read access on an external topic',async()=>{
  const restricted=structuredClone(contract);
  restricted.queries=restricted.queries.filter(q=>q.roles.includes('observer'));
  for (const q of restricted.queries) q.roles=['observer'];
  const reply={...mapping,queries:mapping.queries.filter(q=>q.id!=='itemsMemberOnly')};
  const apply=checks=>bind({ask:async()=>JSON.stringify(reply),level:{...level,checks},contract:restricted,controls:['Add']});
  await apply(level.checks);
  await assert.rejects(apply([...level.checks,{by:'a',detail:'one',visible:false}]),{code:'BINDING_INVALID'});
});

test('an explicit visibility assertion cannot pass by comparing unmeasured reads to empty arrays',async t=>{
  const {beginChange}=await import('../ladder/change-checks.mjs');
  const dir=dirname(tempFile(t)), binding=await bindTo();
  const prior={dir,level,contract,binding,saved:new Map()};
  assert.equal(verify(prior).passed,18);
  const next=structuredClone(contract);
  next.queries[0].input=[{id:'n',type:'integer',required:true}];
  const stage={id:'L1',actors:level.actors,checks:[{preview:'V1',select:'one'},{impact:{a:[],b:[],x:[]}},{adopt:'V2'}]};
  const folder=join(dir,'change');mkdirSync(folder);
  const change=beginChange({dir:folder,level:stage,prior});
  const context={dir:folder,level:stage,contract:next,binding,saved:new Map()};
  assert.deepEqual(change.verify(context),{passed:1,total:3});
  assert.equal(context.version,1);
  const result=JSON.parse(readFileSync(join(folder,'checks.json')));
  assert.match(result.at(-1).error,/VISIBILITY_UNMEASURED/u);
});
