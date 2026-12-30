import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lowerFormula } from '../gen/formula.mjs';
import { diffRules } from '../gen/change.mjs';
import { ruleRows, recordLabel, understanding, renderKernelSummary, releaseKernelSummary } from '../../shared/studio/kernel-understanding.js';

const zh = (cn,en) => cn;
const en = (cn,english) => english;
const load = n => JSON.parse(readFileSync(new URL(`fixtures/board/L${n}.json`,import.meta.url)));
const labels = {
  roles:{writer:'撰写人',observer:'旁观者'},entities:{entry:'登记项',other:'明细'},
  commands:{add:'登记'},queries:{mine:'我的登记'},
  fields:{'entry.qty':'数量','entry.status':'进度','entry.score':'得分','other.qty':'件数','other.status':'状态'},
  inputs:{'add.qty':'本次数量','add.note':'备注'},values:{'entry.status.active':'有效','other.status.active':'在用'},
};
function specimen() {
  const rule = {roles:['writer'],sources:['s']};
  const fields=[{id:'qty',type:'integer',required:true,min:0,max:50},
    {id:'status',type:'enum',values:['active','inactive'],required:true},{id:'score',type:'integer'}];
  return {number:2,labels,changes:[],contract:{roles:['writer','observer'],
    sources:[{id:'s',text:'只看有效的记录。'},{id:'other',text:'另一条依据'}],
    entities:[{id:'entry',fields},{id:'other',fields}],invariants:[],
    commands:[{...rule,id:'add',input:[{id:'qty',type:'integer',required:true,min:0,max:12},{id:'note',type:'text',maxLength:18}],
      guard:['lte',['add',['sum','other',['eq',['row','status'],'active'],['row','qty']],['input','qty']],42],
      effects:[{op:'insert',entity:'entry',set:{qty:['input','qty'],status:'active',score:lowerFormula('Math.floor(input.qty / 3)')}}],
      ensures:[['gte',['row','qty'],0]]}],
    queries:[{...rule,id:'mine',entity:'entry',where:['and',['eq',['row','status'],'active'],
      ['or',['eq',['row','_createdBy'],['actor.id']],['gt',['row','qty'],7]]],fields:['_id','qty','status'],
      order:[{field:'qty',direction:'desc'}],limit:8}]}};
}

test('localized outcomes use the right entity, input and enum scopes and retain integer bounds and aggregation',()=>{
  const spec=specimen(), original=structuredClone(spec);
  const [command,query]=ruleRows(spec);
  assert.equal(command.role,'writer');
  assert.equal(command.roleName,'撰写人');
  assert.equal(command.action,'登记');
  assert.match(command.condition,/本次数量.*0.*12/);
  assert.match(command.condition,/备注.*18/);
  for (const term of ['明细','在用','件数','合计','不超过','42']) assert.ok(command.condition.includes(term),term);
  assert.match(command.result,/登记项.*进度.*有效.*得分.*本次数量.*3.*向下取整/);
  assert.doesNotMatch(command.result,/\b(?:sub|mod|div|Math|input|row)\b|余数/);
  assert.equal(query.action,'我的登记');
  assert.match(query.condition,/进度.*有效.*且.*（.*本人.*或.*数量.*7.*）/);
  assert.match(query.result,/数量.*进度/);
  assert.match(query.result,/8/);
  assert.deepEqual(spec,original);
  const [english]=ruleRows(spec,false);
  assert.doesNotMatch(JSON.stringify(english),/撰写人|登记项|有效|合计/);
  assert.match(english.result,/entry.*active/i);
});

test('only the exact signed floor lowering can collapse, and counting, existence and negation stay readable',()=>{
  const spec=specimen(), op=spec.contract.commands[0];
  op.guard=['and',['not',['exists','other',['eq',['row','qty'],0]]],['lt',['count','other',true],5]];
  op.effects[0].set.score=lowerFormula('Math.floor((input.qty - 8) / 3)');
  const row=ruleRows(spec)[0];
  assert.match(row.condition,/不存在明细.*件数.*0/);
  assert.match(row.condition,/少于.*5|小于.*5/);
  assert.match(row.result,/8.*3.*向下取整/);
  op.effects[0].set.score[2][2]=2;
  const bad=ruleRows(spec)[0];
  assert.doesNotMatch(bad.result,/向下取整/);
  assert.match(bad.result,/余数/);
});

test('record aliases change only the leading entity and labels never become markup, literals or evidence',()=>{
  const ref={entity:'entry',id:7,quote:'entry #7 · entry #7 <原话>'};
  assert.equal(recordLabel(ref,true,labels),'登记项 #7 · entry #7 <原话>');
  assert.equal(recordLabel(ref,false,labels),ref.quote);
  assert.equal(recordLabel({...ref,quote:'untouched #7'},true,labels),'untouched #7');
  assert.equal(recordLabel(ref,true,{entities:{entry:'<script>'}}),'记录 #7 · entry #7 <原话>');
  const spec=specimen();
  spec.labels={roles:{writer:'<i>BAD</i>'}};
  spec.contract.commands[0].effects[0].set.status='some raw value';
  assert.doesNotMatch(ruleRows(spec)[0].roleName,/BAD/);
  assert.match(ruleRows(spec)[0].result,/some raw value/);
});

test('changed restrictions and postconditions are visible even without new actions or field names',()=>{
  const old=specimen(), spec=specimen();
  spec.contract.commands[0].input[0].max=9;
  spec.contract.commands[0].ensures=[['gte',['row','qty'],3]];
  spec.changes=diffRules(old,spec);
  const [add,mine]=ruleRows(spec,true,old);
  assert.equal(add.changed,true);
  assert.equal(mine.changed,false);
  assert.match(add.condition,/本次数量.*9/);
  assert.match(add.details.join(' '),/数量.*3/);
  const onlyPost=specimen();
  onlyPost.contract.commands[0].ensures=spec.contract.commands[0].ensures;
  onlyPost.changes=diffRules(old,onlyPost);
  assert.ok(ruleRows(onlyPost,true,old)[0].changed);
});

// Minimal DOM surface for the same renderer used by the conversation, history and export review.
class Element {
  constructor(tag){this.tagName=tag;this.children=[];this.dataset={};this.attributes={};this.className='';this.listeners={};}
  set textContent(text){this.text=String(text);this.children=[];}
  get textContent(){return (this.text??'')+this.children.map(c=>c.textContent??c).join('');}
  get visible(){return this.hidden?'':(this.text??'')+this.children.filter(c=>this.tagName!=='details'||this.open||c.tagName==='summary').map(c=>c.visible??c).join('');}
  setAttribute(key,value){this.attributes[key]=String(value);}
  removeAttribute(key){delete this.attributes[key];}
  addEventListener(kind,fn){this.listeners[kind]=fn;}
  removeEventListener(kind,fn){if(this.listeners[kind]===fn) delete this.listeners[kind];}
  append(...nodes){for (const child of nodes) {if (typeof child==='object') child.parent=this;this.children.push(child);}}
  add(tag){const e=new Element(tag);this.append(e);return e;}
  createTHead(){return this.add('thead');}
  createTBody(){return this.add('tbody');}
  insertRow(){return this.add('tr');}
  insertCell(){return this.add('td');}
  remove(){this.parent.children=this.parent.children.filter(c=>c!==this);}
  get lastElementChild(){return this.children.at(-1);}
  get all(){return [this,...this.children.flatMap(c=>c.all??[])];}
  contains(element){return this.all.includes(element);}
  querySelectorAll(sel){return this.all.filter(e=>sel.split(',').some(part=>{
    if (part==='[data-testid="kernel-actor"]') return e.dataset.testid==='kernel-actor';
    const attr=part.match(/\[data-kernel-(\w+)\]/)?.[1];
    const key=attr&&'kernel'+attr[0].toUpperCase()+attr.slice(1);
    return key ? key in e.dataset && (!part.includes('[open]')||e.open) : e.tagName===part;
  }));}
  querySelector(sel){return this.querySelectorAll(sel)[0];}
}
function dom(t){
  const doc=new Element('document');
  doc.createElement=tag=>new Element(tag);
  doc.getElementById=id=>doc.all.find(el=>el.id===id);
  globalThis.document=doc;
  t.after(()=>{delete globalThis.document;});
  return doc;
}

test('a compact rule opens its evidence without implying human approval or unmeasured coverage',t=>{
  dom(t);
  const spec=specimen();
  const panel=understanding(spec,zh);
  assert.doesNotMatch(panel.visible,/已确认|通过 \d|已核验|已验证|只看有效|另一条依据|sub\(|sum\(|\bMath\b/);
  assert.match(panel.visible,/撰写人.*登记/);
  assert.match(panel.visible,/角色权限速览/);
  const button=panel.all.find(e=>e.tagName==='button'&&e.textContent.includes('登记'));
  assert.equal(button.attributes['aria-expanded'],'false');
  button.listeners.click();
  assert.equal(button.attributes['aria-expanded'],'true');
  assert.match(panel.visible,/只看有效的记录/);
  assert.doesNotMatch(panel.visible,/另一条依据/);
  assert.match(panel.visible,/50/);
  button.listeners.click();
  assert.doesNotMatch(panel.visible,/只看有效/);
  spec.verification={aligned:true,passed:3,total:3,disagreements:[]};
  const checked=understanding(spec,zh);
  assert.match(checked.visible,/规则检查.*3\/3/);
  assert.doesNotMatch(checked.visible,/独立验收/);
  assert.doesNotMatch(checked.visible,/已确认|规则已核验/);
  spec.verification.strictAligned=false;
  spec.verification.denialDifferences=[{step:2,expected:{code:'TYPE'},actual:{code:'GUARD'}}];
  assert.match(understanding(spec,zh).visible,/拒绝原因.*差异/);
});

test('a one-role review keeps a visible rule table and one source disclosure, and failed checks stay prominent',t=>{
  dom(t);
  const spec={number:1,contract:load(0),changes:[],verification:{aligned:false,passed:0,total:1,
    disagreements:[{scenario:'sample',step:2,sources:['业务要求'],query:'feed',expected:{rows:[]},actual:{rows:[{body:'已写入'}]}}]}};
  const panel=understanding(spec,zh);
  assert.equal(panel.querySelectorAll('table').length,1);
  assert.equal(panel.children.filter(c=>c.tagName==='details').length,1);
  assert.doesNotMatch(panel.visible,/角色权限速览/);
  assert.match(panel.visible,/规则未对齐.*0\/1.*业务要求/);
  assert.match(panel.textContent,/第 2 步.*已写入/);
  const old=understanding({...spec,verification:undefined},en);
  assert.doesNotMatch(old.visible,/undefined|verified|passed/);
  assert.equal(old.querySelectorAll('summary').length,1);
});

test('review explains a rejected automatic revision and names only the disputed blank input',t=>{
  dom(t);
  const spec=specimen();
  spec.verification={aligned:false,passed:1,total:2,revisionError:'REQUIRED_TEXT_RELAXED',
    disagreements:[{scenario:'empty',step:2,sources:['原始业务约束'],command:'add',input:{note:'',other:'never disclose this'},
      expected:{status:'ok',id:1},actual:{status:'denied',code:'GUARD',ruleId:'add'}}]};
  const warning=understanding(spec,zh).querySelector('[data-kernel-disagreements]');
  assert.match(warning.visible,/保留原规则/);
  assert.match(warning.textContent,/备注.*留空/);
  assert.doesNotMatch(warning.textContent,/never disclose|REQUIRED_TEXT/);
  assert.match(understanding(spec,en).visible,/original rule/i);
  spec.verification.revisionError='INDEPENDENT_REGRESSION';
  assert.match(understanding(spec,zh).visible,/已通过.*失败.*保留原规则/);
  assert.match(understanding(spec,en).visible,/previously passing/i);
});

test('history is folded in its original turn, change emphasis follows the affected role, and preview counts come from evidence',t=>{
  const doc=dom(t), log=doc.add('div'), owner=log.add('article');owner.id='turn-past';
  const old={number:3,request:'past',contract:load(2),changes:[]};
  const current={number:4,request:'today',contract:load(3)};current.changes=diffRules(old,current);
  const kernel={session:'first',history:[old],current};
  renderKernelSummary(log,kernel,zh);
  const panel=log.querySelector('[data-kernel-current]');
  assert.equal(owner.querySelector('[data-kernel-history]').open,false);
  assert.match(panel.visible,/本次改变.*老师/);
  assert.equal(panel.all.filter(e=>e.tagName==='tr'&&e.className.includes('changed')).length,1);
  renderKernelSummary(log,kernel,zh);
  assert.equal(log.querySelectorAll('[data-kernel-current]').length,1);
  renderKernelSummary(log,kernel,en);
  assert.match(log.querySelector('[data-kernel-current]').visible,/Project understanding.*V4/);
  const preview={...current,layoutChanged:true,clearedRows:7};
  const draft=understanding(preview,zh,old,true);
  assert.match(draft.visible,/预览.*清空.*7/);
  assert.doesNotMatch(draft.visible,/已采用|已确认/);
  const safe=understanding({...preview,preservedRows:7,clearedRows:0},zh,old,true);
  assert.match(safe.visible,/保留.*7/);
});

test('trial identity changes emphasize only current rows, including after switching language or clearing the project',async t=>{
  const doc=dom(t), log=doc.add('div'), selector=doc.add('select');
  selector.dataset.testid='kernel-actor';
  selector.value='writer-1';
  const kernel={session:'s',history:[{...specimen(),number:1}],current:specimen(),
    actors:[{id:'writer-1',roles:['writer']},{id:'observer-1',roles:['observer']}]};
  const selected=()=>log.querySelectorAll('[data-kernel-role]').filter(row=>row.attributes['aria-current']==='true');
  renderKernelSummary(log,kernel,zh);
  await Promise.resolve();
  assert.equal(selected().length,1);
  assert.equal(selected()[0].dataset.kernelRole,'writer');
  const history=log.querySelector('[data-kernel-history]');
  history.open=true;
  selector.value='observer-1';
  selector.listeners.change();
  assert.equal(selected().length,1);
  assert.equal(selected()[0].dataset.kernelRole,'observer');
  assert.equal(history.contains(selected()[0]),false);
  renderKernelSummary(log,kernel,en);
  await Promise.resolve();
  assert.equal(log.querySelector('[data-kernel-history]').open,true);
  assert.equal(selected()[0].dataset.kernelRole,'observer');
  renderKernelSummary(log,{session:'new',history:[]},en);
  assert.equal(log.querySelectorAll('[data-kernel-current],[data-kernel-history]').length,0);
  assert.equal(selector.listeners.change,undefined);
});

test('long rules keep a meaningful outcome and a compact guard before revealing full calculations and sources',t=>{
  dom(t);
  const spec=specimen(), set=spec.contract.commands[0].effects[0].set;
  set.score=lowerFormula('Math.floor((Math.max(13, input.qty) + 12) / Math.min(4, input.qty + 1))');
  const [add]=ruleRows(spec);
  const panel=understanding(spec,zh);
  const button=panel.all.find(e=>e.tagName==='button'&&e.textContent.includes('登记'));
  assert.match(button.visible,/新增登记项/);
  assert.match(button.visible,/合计.*42/);
  assert.doesNotMatch(button.visible,/向下取整|查看处理结果/);
  button.listeners.click();
  assert.ok(panel.visible.includes(add.condition));
  assert.ok(panel.visible.includes(add.result));
});

test('target limits and role branches survive projection, without treating a deletion as data entry',()=>{
  const contract=load(3), remove=contract.commands.find(c=>c.id==='remove');
  Object.assign(remove.input[0],{min:2,max:46});
  remove.guard=['and',['eq',['actor.hasRole','teacher'],false],remove.guard];
  const rows=ruleRows({contract});
  const student=rows.find(row=>row.id==='remove'&&row.role==='student');
  assert.match(student.condition,/2.*46.*本人/);
  assert.doesNotMatch(student.details.join(' '),/字段要求/);
  assert.match(rows.find(row=>row.id==='remove'&&row.role==='teacher').condition,/不可用/);
  assert.doesNotMatch(JSON.stringify(rows),/true 是|false 否|false 是|true 否/);
});

test('a direct enum input uses only its own destination labels, with a separate literal in the source',()=>{
  const spec=specimen(), cmd=spec.contract.commands[0];
  cmd.input.push({id:'progress',type:'enum',values:['active','inactive'],default:'active'});
  cmd.effects[0].set.status=['input','progress'];
  cmd.guard=['eq',['input','progress'],'active'];
  spec.labels={...labels,inputs:{...labels.inputs,'add.progress':'初始进度'}};
  const [row]=ruleRows(spec);
  assert.match(row.condition,/初始进度.*有效.*默认有效.*初始进度为有效/);
  assert.doesNotMatch(row.condition,/在用/);
  assert.match(ruleRows(spec,false)[0].condition,/active/);
});

test('removed actions and a change to a shared constraint remain explicit without relying on project labels',t=>{
  dom(t);
  const old=specimen(), current=specimen();
  current.contract.commands=[];
  current.contract.invariants=[{id:'limit',check:['lte',['count','other',['eq',['row','status'],'active']],28],sources:['s']}];
  current.changes=diffRules(old,current);
  const panel=understanding(current,zh,old);
  assert.match(panel.visible,/本次移除.*撰写人.*登记/);
  assert.match(panel.visible,/整体限制.*明细.*在用.*条数.*不超过.*28/);
});

test('an ambiguous old action keeps its id and distinct queries keep theirs when no labels were saved',()=>{
  const spec=specimen();
  delete spec.labels;
  spec.contract.commands[0].id='book';
  spec.contract.queries.push({...spec.contract.queries[0],id:'others'});
  const [op,first,second]=ruleRows(spec);
  assert.equal(op.action,'book');
  assert.notEqual(first.action,second.action);
  assert.match(ruleRows(spec,false)[1].action,/mine/);
});

test('shared constraints and long aggregate restrictions lead with the bound, and retain their full scope when opened',t=>{
  dom(t);
  const spec=specimen();
  const subset=['and',['eq',['row','status'],'active'],['eq',['row','_createdBy'],['actor.id']],
    ['or',['gte',['row','qty'],12],['lt',['row','qty'],4]],['gt',['row','score'],3]];
  const check=['lte',['sum','other',subset,['row','qty']],128];
  spec.contract.invariants=[{id:'capacity',check,sources:['other']}];
  spec.contract.commands[0].guard=['and',['gte',['input','qty'],0],check];
  const panel=understanding(spec,zh);
  const entry=panel.querySelectorAll('button').find(b=>b.visible.includes('登记'));
  const shared=panel.querySelectorAll('button').find(b=>b.visible.includes('整体限制'));
  assert.match(entry.visible,/合计.*不超过.*128/);
  assert.ok(shared);
  assert.match(shared.visible,/合计.*不超过.*128/);
  assert.doesNotMatch(shared.visible,/本人创建|另一条依据/);
  shared.listeners.click();
  assert.match(panel.visible,/本人创建.*件数.*12.*4.*3.*128.*另一条依据/);
});

test('a strict reason mismatch or missing counts cannot be presented as full verification',t=>{
  dom(t);
  const spec=specimen();
  spec.verification={aligned:true,strictAligned:false,passed:2,total:2,disagreements:[],denialDifferences:[
    {scenario:'a',step:2,expected:{code:'TYPE',ruleId:'add'},actual:{code:'GUARD',ruleId:'add'},unchanged:true}]};
  const panel=understanding(spec,zh);
  assert.doesNotMatch(panel.visible,/独立验收 2\/2|已确认/);
  assert.match(panel.visible,/拒绝原因.*差异/);
  assert.match(panel.textContent,/第 2 步.*输入.*条件.*未写入/);
  spec.verification={aligned:true,total:0,passed:0};
  assert.doesNotMatch(understanding(spec,zh).visible,/0\/0|已验证/);
  spec.verification={aligned:false,disagreements:[{scenario:'b',step:3,query:'mine',sources:['独立原话'],
    expected:{rows:[{qty:12,status:'active'}]},actual:{rows:[]}}]};
  const warning=understanding(spec,zh).querySelector('[data-kernel-disagreements]');
  assert.match(warning.textContent,/我的登记.*数量.*12.*进度.*有效.*无可见记录/);
});

test('insert defaults are outcomes, absent fields in an update are left alone, and reads preserve boolean conditions',()=>{
  const spec=specimen(), {fields}=spec.contract.entities[0], insert=spec.contract.commands[0];
  fields.find(f=>f.id==='status').default='active';
  fields.push({id:'open',type:'boolean',default:false});
  delete insert.effects[0].set.status;
  spec.labels={...labels,fields:{...labels.fields,'entry.open':'开放'}};
  spec.contract.queries[0].where=['and',['row','open'],['in',['row','status'],'active','inactive']];
  const [created,read]=ruleRows(spec);
  assert.match(created.result,/进度为有效/);
  assert.match(created.result,/开放.*否/);
  assert.match(read.condition,/开放.*是.*且.*进度.*有效/);
  const effect=insert.effects[0];
  effect.op='update';
  insert.target={entity:'entry',by:'id'};
  insert.input.push({id:'id',type:'integer',required:true});
  assert.doesNotMatch(ruleRows(spec)[0].result,/开放|进度/);
  const english=ruleRows(spec,false);
  assert.match(english[1].condition,/open.*yes.*and.*status/);
});

test('completed state labels express a negative result without rewriting short adjectives',()=>{
  const spec=specimen(), command=spec.contract.commands[0];
  spec.contract.entities[0].fields.push({id:'done',type:'boolean'});
  command.effects[0].set.done=false;
  spec.labels={...labels,fields:{...labels.fields,'entry.done':'已归还'}};
  assert.match(ruleRows(spec)[0].result,/未归还/);
  command.effects[0].set.done=true;
  assert.match(ruleRows(spec)[0].result,/已归还/);
  spec.labels.fields['entry.done']='已知';
  assert.match(ruleRows(spec)[0].result,/已知 是/);
});

test('boolean choices and nested comparisons are displayed in business language',()=>{
  const spec=specimen();
  spec.contract.queries[0].where=['and',['in',['actor.hasRole','writer'],true,false],
    ['or',['lt',['row','qty'],9],['not',['eq',['row','status'],'inactive']]]];
  assert.doesNotMatch(ruleRows(spec)[1].condition,/\b(?:true|false)\b/);
  assert.match(ruleRows(spec)[1].condition,/数量.*9.*或.*进度/);
});

test('mixed display terms follow the same limits as the host, with no partial translations or changed quotes',()=>{
  const spec=structuredClone(specimen());
  Object.assign(spec.labels.roles,{writer:' VIP 会员（A） '});
  Object.assign(spec.labels.entities,{entry:'24小时登记'});
  Object.assign(spec.labels.fields,{'entry.qty':'数量（件）','entry.status':'状态 / A'});
  Object.assign(spec.labels.inputs,{'add.qty':'本次（件）'});
  Object.assign(spec.labels.values,{'entry.status.active':'有效 · V2'});
  spec.labels.commands.add='登记 2.0';
  spec.labels.queries.mine='我的 A 类登记';
  const [add,mine]=ruleRows(spec);
  assert.equal(add.roleName,'VIP 会员（A）');
  assert.equal(add.action,'登记 2.0');
  assert.match(add.condition,/本次（件）/);
  assert.match(add.result,/24小时登记.*状态 \/ A为有效 · V2/);
  assert.equal(mine.action,'我的 A 类登记');
  assert.match(mine.result,/数量（件）/);
  assert.doesNotMatch(JSON.stringify(ruleRows(spec,false)),/有效|登记|本次|会员/);
  const ref={entity:'entry',quote:'entry #8 · entry VIP #9'};
  assert.equal(recordLabel(ref,true,spec.labels),'24小时登记 #8 · entry VIP #9');
  for(const text of ['a'.repeat(41),' \n','\t短词','<a>','坏\u007f词','   ']) {
    assert.equal(recordLabel(ref,true,{entities:{entry:text}}),'记录 #8 · entry VIP #9');
  }
  assert.equal(recordLabel(ref,true,{entities:{entry:'🟢'.repeat(40)}}),'🟢'.repeat(40)+' #8 · entry VIP #9');
  assert.equal(recordLabel({entity:'bookRoom',quote:'bookRoom #3 · bookRoom'},true),'book Room #3 · bookRoom');
});

test('field and state aliases follow a unique column, including filters and the enclosing row',()=>{
  const spec=structuredClone(specimen()), [cmd]=spec.contract.commands, [query]=spec.contract.queries;
  delete spec.labels.inputs['add.qty'];
  assert.match(ruleRows(spec)[0].condition,/数量.*12/);
  query.input=[{id:'choice',type:'enum',values:['active','inactive']}];
  query.where=['and',['eq',['row','status'],['input','choice']],['exists','other',
    ['and',['eq',['row','status'],'active'],['eq',['row','status',1],'active']]]];
  const read=ruleRows(spec)[1];
  assert.match(read.condition,/进度.*有效.*明细.*状态为在用.*本条登记项的进度为有效/);
  assert.doesNotMatch(read.condition,/choice|active\s*\//);
  spec.labels.inputs['mine.choice']='选择进度';
  assert.match(ruleRows(spec)[1].condition,/选择进度.*有效/);
  cmd.effects.push({op:'insert',entity:'other',set:{qty:['input','qty']}});
  assert.match(ruleRows(spec)[0].condition,/qty.*12/);
});

function editExample() {
  const spec=structuredClone(specimen()), cmd=spec.contract.commands[0];
  Object.assign(cmd,{roles:['writer','observer'],guard:true,ensures:[],target:{entity:'entry',by:'id'},
    input:[{id:'id',type:'integer'},{id:'qty',type:'integer'},{id:'score',type:'integer'}],
    effects:[{op:'update',entity:'entry',set:{qty:['input','qty']}}]});
  spec.labels.inputs={'add.qty':'数量','add.score':'得分'};
  spec.labels.commands.add='调整';
  return spec;
}

test('same-name assignments identify the changed field and expose the former assignment on demand',t=>{
  dom(t);
  const old=editExample(), next=editExample();
  next.contract.commands[0].effects[0].set={score:['input','score']};
  next.changes=diffRules(old,next);
  const update=ruleRows(next,true,old)[0];
  assert.ok(update.changed);
  assert.match(update.result,/更新登记项.*得分/);
  const panel=understanding(next,zh,old,true);
  const toggle=panel.querySelectorAll('button').find(b=>b.visible.includes('撰写人'));
  assert.match(toggle.visible,/本次改变.*得分/);
  toggle.listeners.click();
  assert.match(panel.visible,/上版.*数量/);
});

test('an identical label cannot hide a different source, destination entity or role branch',()=>{
  const old=editExample();
  old.labels.inputs['add.score']='数量';
  const next=structuredClone(old);
  next.contract.commands[0].effects[0].set.qty=['if',['actor.hasRole','observer'],['input','score'],['input','qty']];
  next.changes=diffRules(old,next);
  for(const zh of [true,false]) {
    const rows=ruleRows(next,zh,old).filter(r=>r.group==='commands');
    assert.deepEqual(rows.map(r=>[r.role,r.changed]),[['writer',false],['observer',true]]);
  }
  old.labels.entities.other=old.labels.entities.entry;
  old.labels.fields['other.qty']='数量';
  old.labels.fields['other.score']='得分';
  old.labels.fields['other.status']='进度';
  old.labels.values['other.status.active']='有效';
  const moved=structuredClone(old), op=moved.contract.commands[0];
  op.target.entity='other';
  op.effects[0].entity='other';
  moved.changes=diffRules(old,moved);
  assert.ok(ruleRows(moved,true,old)[0].changed);
});

test('removed concepts retain their old names and renamed labels do not create a spurious prior rule',t=>{
  dom(t);
  const old=structuredClone(specimen()), next=structuredClone(old);
  next.contract.roles.pop(); next.contract.entities.pop();
  delete next.labels.entities.other;
  delete next.labels.roles.observer;
  next.labels.fields['entry.status']='当前阶段';
  next.contract.commands[0].guard=true;
  next.changes=diffRules(old,next);
  const panel=understanding(next,zh,old);
  assert.match(panel.visible,/本次移除 · 旁观者/);
  assert.match(panel.visible,/本次移除 · 明细/);
  const toggle=panel.querySelectorAll('button').find(b=>b.visible.includes('登记'));
  toggle.listeners.click();
  const before=panel.all.find(el=>el.className==='kernel-before');
  assert.match(before.visible,/合计/);
  assert.doesNotMatch(before.visible,/进度为有效|新增登记项/);
});

test('the first view keeps actions and scoped visibility, with projected columns and the matrix on demand',t=>{
  dom(t);
  const spec=specimen(), panel=understanding(spec,zh);
  const matrix=panel.all.find(el=>el.className==='kernel-roles').querySelector('details');
  assert.equal(matrix.open,false);
  assert.match(panel.visible,/撰写人.*我的登记.*本人创建/);
  assert.doesNotMatch(panel.visible,/显示编号|有填写要求|字段要求|排序依据/);
  const button=panel.querySelectorAll('button').find(b=>b.visible.includes('我的登记'));
  button.listeners.click();
  assert.match(panel.visible,/显示编号.*数量.*进度.*8.*排序依据/);
  matrix.open=true;
  assert.match(panel.visible,/可见范围.*可用操作/);
});

test('a preview leads with the new restriction and keeps all unchanged actions accessible in contract order',t=>{
  dom(t);
  const old=editExample(), next=editExample();
  for(const spec of [old,next]) {
    const cmd=spec.contract.commands[0];
    spec.contract.commands.unshift({...cmd,id:'keep'});
    spec.labels.commands.keep='核对';
  }
  next.contract.commands[1].guard=['lte',['row','qty'],25];
  next.changes=diffRules(old,next);
  const panel=understanding(next,zh,old,true);
  assert.match(panel.visible,/本次改变.*撰写人.*调整.*数量不超过25/);
  assert.doesNotMatch(panel.visible,/核对|我的登记|目标记录可见/);
  const rest=panel.querySelectorAll('details').find(el=>el.visible.includes('其他规则'));
  assert.ok(rest);
  rest.open=true;
  assert.match(panel.visible,/核对.*我的登记/);
  assert.match(panel.querySelector('[data-kernel-role]').textContent,/核对、调整/);
  const toggle=panel.querySelectorAll('button').find(b=>b.visible.includes('调整'));
  toggle.listeners.click();
  assert.match(panel.visible,/目标记录可见/);
});

test('detached transcript nodes preserve expanded history only for the same revision, respecting a manual close',t=>{
  const doc=dom(t), log=doc.add('div');
  const history={...specimen(),number:1,request:'first'}, active={...specimen(),request:'second'};
  const kernel={session:'a',history:[history],current:active};
  const draw=()=>{
    for(const child of [...log.children]) child.remove();
    const owner=log.add('article'); owner.id=`turn-${history.request}`;
    renderKernelSummary(log,kernel,zh);
    return owner.querySelector('[data-kernel-history]');
  };
  const first=draw();
  first.open=true;
  kernel.session='b';
  const second=draw();
  assert.equal(second.open,true);
  assert.equal(second.querySelector('table').parent.open,true);
  second.open=false;
  assert.equal(draw().open,false);
  log.querySelector('[data-kernel-history]').open=true;
  kernel.session='c'; history.request='another-project';
  assert.equal(draw().open,false);
  assert.equal(log.querySelectorAll('[data-kernel-current]').length,1);
});

test('a unique unnamed query does not repeat the operation id and a state transition keeps other limits',t=>{
  dom(t);
  const spec=editExample(), cmd=spec.contract.commands[0];
  delete spec.labels.queries;
  spec.labels.values['entry.status.inactive']='无效（B）';
  cmd.guard=['and',['eq',['row','status'],'active'],['lte',['row','qty'],25]];
  cmd.effects[0].set={status:'inactive'};
  const [edit,query]=ruleRows(spec);
  assert.equal(query.action,'查看登记项');
  const panel=understanding(spec,zh);
  const button=panel.querySelectorAll('button').find(b=>b.visible.includes('调整'));
  assert.match(button.visible,/进度.*有效.*无效（B）.*数量不超过25/);
  assert.equal(button.visible.match(/进度/g).length,1);
  button.listeners.click();
  assert.ok(panel.visible.includes(edit.result));
  assert.ok(panel.visible.includes(edit.condition));
  cmd.guard[0]='or';
  const alternative=understanding(spec,zh);
  assert.match(alternative.visible,/进度为无效（B）.*进度为有效 或 数量不超过25/);
});

test('a legacy write rule separates its precondition from the resulting write',t=>{
  dom(t);
  const panel=understanding(specimen(),zh);
  const write=panel.querySelectorAll('button').find(button=>button.visible.includes('登记') && button.visible.includes('操作结果'));
  assert.ok(write);
  assert.match(write.visible,/须满足.*合计.*不超过42.*操作结果.*新增登记项/);
  assert.doesNotMatch(write.visible,/操作结果.*须满足/);
});

test('when display names coincide, changed assignments identify both input ids in the disclosure only',t=>{
  dom(t);
  const old=editExample(); old.labels.inputs['add.score']='数量';
  const next=structuredClone(old);
  next.contract.commands[0].effects[0].set.qty=['input','score'];
  next.changes=diffRules(old,next);
  const panel=understanding(next,zh,old,true);
  const button=panel.querySelectorAll('button').find(b=>b.visible.includes('调整'));
  assert.doesNotMatch(button.visible,/qty|score/);
  button.listeners.click();
  assert.match(panel.visible,/上版.*qty.*score/);
});

test('an input-only boundary change is visible while unchanged form details stay folded',t=>{
  dom(t);
  const old=specimen(), next=specimen();
  next.contract.commands[0].input[0].max=10;
  next.changes=diffRules(old,next);
  const panel=understanding(next,zh,old,true);
  assert.match(panel.visible,/本次改变.*本次数量.*10/);
  assert.doesNotMatch(panel.visible,/备注|18 个字符/);
});

test('the export review and read-only history show the role table immediately while chat stays compact',t=>{
  dom(t);
  const spec=specimen();
  for (const [options,expanded] of [[{review:true},true],[{history:true},true],[{},false]]) {
    const panel=understanding(spec,zh,undefined,false,options);
    const tables=panel.querySelectorAll('table');
    assert.equal(tables.length,1);
    assert.equal(tables[0].parent.open,expanded);
    assert.equal(panel.visible.includes('可见范围'),expanded);
  }
});

test('references name an operation only without an entity and keep record text intact in both languages',()=>{
  const terms={...labels,commands:{add:'登记（A）'},queries:{mine:'我的登记 2.0'}};
  assert.equal(recordLabel({command:'add'},true,terms),'登记（A）');
  assert.equal(recordLabel({query:'mine',quote:'mine'},true,terms),'我的登记 2.0');
  assert.equal(recordLabel({command:'add'},false,terms),'add');
  assert.equal(recordLabel({query:'mine'},false,terms),'mine');
  assert.equal(recordLabel({query:'recentItems'},true,terms),'recentItems');
  assert.equal(recordLabel({command:'add',quote:'add · 原话 add'},true,terms),'登记（A） · 原话 add');
  const ref={entity:'entry',command:'add',query:'mine',quote:'entry #7 · add · mine'};
  assert.equal(recordLabel(ref,true,terms),'登记项 #7 · add · mine');
  assert.equal(recordLabel(ref,false,terms),ref.quote);
  assert.equal(recordLabel({entity:'entry',command:'add',id:7},true,terms),'登记项 #7');
  for(const unknown of [{},{query:undefined},{command:3},{query:' '},{command:null,quote:null}]) {
    assert.equal(recordLabel(unknown,true,terms),'');
  }
});

const locators=panel=>panel.querySelectorAll('[data-kernel-locate]');

test('locating uses an independent native button per role and only an explicit click reaches the prototype',async t=>{
  const doc=dom(t), log=doc.add('div'), select=doc.add('select');
  select.dataset.testid='kernel-actor'; select.value='first';
  const current=editExample(), calls=[];
  current.contract.invariants=[{id:'limit',check:['lte',['count','entry',true],20],sources:['s']}];
  const kernel={session:'active',current,history:[],actors:[{id:'first',roles:['writer']},{id:'second',roles:['observer']}]};
  renderKernelSummary(log,kernel,zh,ref=>calls.push(ref));
  await Promise.resolve();
  const panel=log.querySelector('[data-kernel-current]');
  const buttons=locators(panel);
  assert.deepEqual(buttons.map(b=>b.dataset.kernelLocate),['commands.add','queries.mine','commands.add']);
  const [write,query,other]=buttons;
  for (const button of buttons) {
    assert.equal(button.tagName,'button');
    assert.equal(button.type,'button');
    assert.equal(button.parent.tagName,'div');
    assert.equal(button.attributes.title,button.attributes['aria-label']);
    assert.match(button.attributes.title,/定位.*(?:撰写人|旁观者).*(?:调整|我的登记)/);
  }
  const toggle=write.parent.children.find(el=>'aria-expanded' in el.attributes);
  toggle.listeners.click();
  select.value='second'; select.listeners.change();
  assert.deepEqual(calls,[]);
  assert.equal(panel.querySelectorAll('[data-kernel-role]').find(r=>r.attributes['aria-current']==='true').dataset.kernelRole,'observer');
  other.listeners.click(); query.listeners.click(); write.listeners.click();
  assert.deepEqual(calls,[{group:'commands',id:'add',role:'observer'},{group:'queries',id:'mine',role:'writer'},
    {group:'commands',id:'add',role:'writer'}]);
  assert.equal(toggle.attributes['aria-expanded'],'true');
  toggle.listeners.click();
  assert.equal(calls.length,3);
});

test('only the active chat card has locators, including preview and never history, review or detached versions',async t=>{
  const doc=dom(t), log=doc.add('div'), calls=[];
  const old={...specimen(),number:1,request:'old'},current={...specimen(),request:'current'};
  const kernel={session:'v2',current,history:[old]};
  const onLocate=ref=>calls.push(ref);
  renderKernelSummary(log,kernel,zh);
  assert.equal(locators(log).length,0);
  renderKernelSummary(log,kernel,zh,onLocate);
  const [retired]=locators(log);
  assert.ok(retired);
  kernel.preview={...specimen(),request:'preview'};
  kernel.preview.contract.commands[0].id='amend';
  kernel.preview.changes=diffRules(current,kernel.preview);
  kernel.session='preview';
  renderKernelSummary(log,kernel,en,onLocate);
  await Promise.resolve();
  assert.equal(log.querySelectorAll('[data-kernel-history]').length,2);
  for (const history of log.querySelectorAll('[data-kernel-history]')) assert.equal(locators(history).length,0);
  for(const options of [{onLocate},{review:true,onLocate},{history:true,onLocate}]) {
    assert.equal(locators(understanding(current,zh,old,false,options)).length,0);
  }
  const buttons=locators(log);
  assert.deepEqual(buttons.map(e=>e.dataset.kernelLocate),['commands.amend','queries.mine']);
  assert.match(buttons[0].attributes['aria-label'],/Locate.*writer.*amend/);
  retired.listeners.click?.();
  assert.deepEqual(calls,[]);
  buttons[0].listeners.click();
  assert.deepEqual(calls,[{group:'commands',id:'amend',role:'writer'}]);
  renderKernelSummary(log,kernel,en);
  assert.equal(locators(log).length,0);
});

test('a replacement callback keeps disclosures open and release clears identity, location and history state',async t=>{
  const doc=dom(t), log=doc.add('div'), select=doc.add('select');
  select.dataset.testid='kernel-actor'; select.value='first';
  const kernel={session:'s',current:specimen(),history:[{...specimen(),number:1,request:'first'}],actors:[{id:'first',roles:['writer']}]};
  const calls=[];
  renderKernelSummary(log,kernel,zh,()=>calls.push('stale'));
  releaseKernelSummary(log);
  await Promise.resolve();
  assert.equal(select.listeners.change,undefined);
  renderKernelSummary(log,kernel,zh,()=>calls.push('old'));
  await Promise.resolve();
  const [button]=locators(log), toggle=button.parent.children.find(el=>'aria-expanded' in el.attributes);
  toggle.listeners.click();
  log.querySelector('[data-kernel-history]').open=true;
  renderKernelSummary(log,kernel,zh,()=>calls.push('new'));
  assert.equal(locators(log)[0],button);
  assert.equal(toggle.attributes['aria-expanded'],'true');
  button.listeners.click();
  assert.deepEqual(calls,['new']);
  assert.equal(typeof select.listeners.change,'function');
  releaseKernelSummary(log);
  releaseKernelSummary(log);
  assert.equal(select.listeners.change,undefined);
  assert.equal(button.listeners.click,undefined);
  renderKernelSummary(log,kernel,zh,()=>calls.push('fresh'));
  assert.equal(log.querySelector('[data-kernel-history]').open,false);
  locators(log)[0].listeners.click();
  assert.deepEqual(calls,['new','fresh']);
  releaseKernelSummary(log);
});

test('a working version replaced by a preview in the same render session cannot retain old targets',t=>{
  const log=dom(t).add('div'), calls=[], locate=ref=>calls.push(ref);
  const kernel={session:'persistent',current:{...specimen(),request:'current'},history:[]};
  renderKernelSummary(log,kernel,zh,locate);
  const initial=locators(log)[0];
  kernel.preview={...specimen(),request:'candidate'};
  kernel.preview.contract.commands[0].id='revise';
  kernel.preview.changes=diffRules(kernel.current,kernel.preview);
  renderKernelSummary(log,kernel,zh,locate);
  assert.equal(locators(log)[0].dataset.kernelLocate,'commands.revise');
  initial.listeners.click?.();
  assert.deepEqual(calls,[]);
  delete kernel.preview;
  renderKernelSummary(log,kernel,zh,locate);
  assert.equal(locators(log)[0].dataset.kernelLocate,'commands.add');
  releaseKernelSummary(log);
});

const byCreator=['eq',['row','_createdBy'],['actor.id']];
const activeState=['eq',['row','status'],'active'];
function restrictionExample(guard,where=true) {
  const spec=editExample(), op=spec.contract.commands[0], q=spec.contract.queries[0];
  Object.assign(op,{guard,effects:[{op:'update',entity:'entry',set:{status:'inactive'}}]});
  Object.assign(q,{where,roles:['writer','observer']});
  spec.labels.values['entry.status.inactive']='已关闭';
  spec.labels.values['entry.status.draft']='草稿';
  spec.contract.entities[0].fields[1].values.push('draft');
  return spec;
}
function changeCard(old,next,tr=zh,preview=false) {
  next.changes=diffRules(old,next);
  const panel=understanding(next,tr,old,preview);
  const changed=panel.all.filter(e=>e.className==='kernel-rule changed');
  return {panel,changed,text:changed[0]?.querySelector('button').visible};
}

test('an ownership change is explicit before expansion in preview and adoption, scoped by role, with live location and original evidence',t=>{
  const doc=dom(t), log=doc.add('div'), calls=[];
  const old=restrictionExample(['and',activeState,['or',['actor.hasRole','observer'],byCreator]]);
  const next=restrictionExample(activeState);
  old.number=1; old.request='initial'; next.request='edit'; next.changes=diffRules(old,next);
  next.contract.sources[0].text='保留原来的状态要求。';
  for (const preview of [true,false]) {
    const kernel=preview ? {current:old,preview:next,history:[]} : {current:next,history:[old]};
    kernel.session=preview?'preview':'adopted';
    for (const tr of [zh,en]) {
      renderKernelSummary(log,kernel,tr,ref=>calls.push(ref));
      const panel=log.querySelector('[data-kernel-current]'), history=log.querySelector('[data-kernel-history]');
      const changed=panel.all.filter(e=>e.className.includes('kernel-rule changed'));
      assert.equal(changed.length,1);
      const toggle=changed[0].querySelector('button');
      assert.equal(toggle.attributes['aria-expanded'],'false');
      if(tr===zh) {
        assert.match(toggle.visible,/撰写人.*仅.*创建人.*同一角色.*仍需.*进度为有效/);
        assert.doesNotMatch(toggle.visible,/旁观者|保留原来的状态要求|目标记录可见/);
        assert.equal(toggle.visible.match(/进度为有效/g).length,1);
        assert.match(history.textContent,/本人创建/);
        assert.doesNotMatch(history.textContent,/同一角色/);
      } else {
        assert.match(toggle.visible,/writer.*only the creator.*this role.*status is active/i);
        assert.doesNotMatch(toggle.visible,/创建人|true|false/);
      }
      const [locate]=locators(changed[0]);
      assert.equal(locate.dataset.kernelLocateRole,'writer');
      assert.equal(locators(history).length,0);
      locate.listeners.click();
      assert.equal(toggle.attributes['aria-expanded'],'false');
      toggle.listeners.click();
      assert.match(changed[0].visible,tr===zh?/上版.*本人创建.*目标记录可见.*保留原来的状态要求/:/Previously.*Created by me.*The record is visible.*保留原来的状态要求/);
    }
  }
  assert.deepEqual(calls,Array(4).fill({group:'commands',id:'add',role:'writer'}));
});

test('a creator condition removed from one alternative is a narrower disjunction, never a blanket grant',t=>{
  dom(t);
  const low=['lte',['row','qty'],7];
  const a=restrictionExample(['and',activeState,['or',byCreator,low]]), b=restrictionExample(['and',low,activeState]);
  const {text}=changeCard(a,b);
  assert.match(text,/不再.*本人创建.*数量不超过7.*仍需.*进度为有效/);
  assert.doesNotMatch(text,/同一角色|不再限|所有人|无额外条件/);
  assert.equal(text.match(/数量不超过7/g).length,1);
  const reverse=changeCard(b,a).text;
  assert.match(reverse,/新增.*备选.*本人创建.*数量不超过7.*仍需.*进度为有效/);
  assert.doesNotMatch(reverse,/仅限本人|同一角色/);
});

test('a conjunct removal alone cannot prove access through a restricted query or an identity-dependent remainder',t=>{
  dom(t);
  const gate=['and',['eq',['actor.id'],['row','_createdBy']],activeState];
  const scoped=changeCard(restrictionExample(gate,byCreator),restrictionExample(activeState,byCreator));
  assert.match(scoped.text,/取消.*本人创建.*可见.*进度为有效/);
  assert.doesNotMatch(scoped.text,/同一角色|任何人|都能|都可|全部记录/);
  const nested=['not',['exists','other',byCreator]];
  const {text}=changeCard(restrictionExample(['and',byCreator,nested]),restrictionExample(nested));
  assert.match(text,/取消.*本人创建.*不存在明细.*本人创建/);
  assert.doesNotMatch(text,/同一角色|都能|都可/);
  const disabled=changeCard(restrictionExample(gate),restrictionExample(false));
  assert.match(disabled.text,/不可用/);
  assert.doesNotMatch(disabled.text,/同一角色|不再限|无额外条件/);
});

test('nested required limits show both bounds and retain common status and ownership only once',t=>{
  dom(t);
  const low=n=>['lte',['row','qty'],n];
  const old=restrictionExample(['and',['and',byCreator,activeState],low(25)]);
  const next=restrictionExample(['and',low(12),['and',activeState,byCreator]]);
  const {text}=changeCard(old,next);
  assert.match(text,/数量.*25.*12/);
  for (const term of ['数量','本人创建','进度为有效']) assert.equal(text.split(term).length,2,text);
  assert.match(changeCard(old,next,en).text,/qty.*25.*12.*status is active.*created by me/i);
  const draft=restrictionExample(['and',byCreator,['eq',['row','status'],'draft']]);
  const state=changeCard(restrictionExample(['and',byCreator,activeState]),draft);
  assert.match(state.text,/进度.*有效.*草稿.*本人创建/);
  assert.equal(state.text.match(/草稿/g).length,1);
});

test('nested filters and time comparisons preserve their logical grouping and query scope',t=>{
  dom(t);
  const time=['lt',['now'],['row','_createdAt']];
  const was=['and',activeState,['or',byCreator,['and',time,['lt',['row','qty'],5]]]];
  const now=['and',activeState,['or',byCreator,['and',time,['lt',['row','qty'],2]]]];
  const {text}=changeCard(restrictionExample(true,was),restrictionExample(true,now));
  assert.match(text,/我的登记/);
  assert.match(text,/当前时间.*创建时间.*5.*2/);
  assert.match(text,/或|备选/);
  assert.equal(text.match(/本人创建/g).length,1);
  assert.equal(text.match(/进度为有效/g).length,1);
  assert.doesNotMatch(text,/同一角色|全部记录/);
  const altered=changeCard(restrictionExample(time),restrictionExample(['lte',['now'],['row','_createdAt']]));
  assert.match(altered.text,/当前时间小于创建时间.*当前时间不超过创建时间/);
});

test('input limit changes include the old bound before opening details',t=>{
  dom(t);
  const old=specimen(), next=specimen();
  next.contract.commands[0].input[0].max=10;
  const {text}=changeCard(old,next);
  assert.match(text,/本次数量.*12.*10/);
  assert.doesNotMatch(text,/备注|18 个字符/);
});

test('switching between all and any of the same requirements names the connective once and keeps other constraints',t=>{
  dom(t);
  const low=['lte',['row','qty'],9];
  const a=restrictionExample(['and',activeState,byCreator,low]);
  const b=restrictionExample(['and',activeState,['or',low,byCreator]]);
  const relaxed=changeCard(a,b).text;
  assert.match(relaxed,/同时满足.*至少满足一项/);
  assert.match(relaxed,/仍需进度为有效/);
  assert.doesNotMatch(relaxed,/同一角色|取消条件|无额外条件/);
  assert.equal(relaxed.split('本人创建').length,2);
  assert.equal(relaxed.split('数量不超过9').length,2);
  const tightened=changeCard(b,a).text;
  assert.match(tightened,/至少满足一项.*同时满足/);
  assert.equal(tightened.split('本人创建').length,2);
});

test('an input bound repeated by the guard appears once alongside the retained condition',t=>{
  dom(t);
  function sample(n) {
    const s=restrictionExample(['and',activeState,['lte',['input','qty'],n]]);
    s.contract.commands[0].input.find(f=>f.id==='qty').max=n;
    return s;
  }
  const {text}=changeCard(sample(17),sample(12));
  assert.equal(text.match(/17/g).length,1);
  assert.equal(text.match(/12/g).length,1);
  assert.match(text,/仍需进度为有效/);
});

test('removing a role block never promises access to invisible targets',t=>{
  dom(t);
  const old=restrictionExample(['actor.hasRole','observer'],byCreator), next=restrictionExample(true,byCreator);
  const {text,changed}=changeCard(old,next);
  assert.equal(changed.length,1);
  assert.match(text,/撰写人.*原来不可用.*可见/);
  assert.doesNotMatch(text,/不再限制|全部记录|同一角色/);
  assert.match(changeCard(old,next,en).text,/writer.*previously unavailable.*visible/i);
});

test('a changed result is distinct from a changed starting state, and history keeps the previous result',t=>{
  dom(t);
  const old=restrictionExample(activeState), next=restrictionExample(activeState);
  next.contract.commands[0].effects[0].set.status='draft';
  const {text,changed}=changeCard(old,next);
  assert.match(text,/操作后.*进度.*已关闭.*草稿.*仍需.*有效/);
  assert.equal(text.split('草稿').length,2);
  changed[0].querySelector('button').listeners.click();
  assert.match(changed[0].visible,/上版.*进度为已关闭.*结果.*进度为草稿/);
  assert.match(changeCard(old,next,en).text,/resulting status.*inactive.*draft.*active/i);
});

test('a shared total and a query limit compare both values without restating the whole calculation',t=>{
  dom(t);
  const old=specimen(), next=specimen();
  const total=n=>({id:'ceiling',check:['lte',['sum','other',['eq',['row','status'],'active'],['row','qty']],n]});
  old.contract.invariants=[total(32)]; next.contract.invariants=[total(26)];
  next.contract.queries[0].limit=4;
  const {changed}=changeCard(old,next);
  const [read,shared]=changed.map(e=>e.querySelector('button').visible);
  assert.match(read,/我的登记.*8.*4/);
  assert.match(shared,/整体限制.*在用.*合计.*32.*26/);
  assert.equal(shared.split('合计').length,2);
});

test('rule evidence is opt-in, role-specific and claims only observable results',t=>{
  dom(t);
  const spec=specimen();
  spec.verification={aligned:true,passed:2,total:2,disagreements:[],actions:[
    {group:'commands',id:'add',role:'writer',success:2,denied:1,unchanged:1},
    {group:'queries',id:'mine',role:'writer',visible:3,empty:1,denied:0,transition:true,control:true,separateReaders:true},
    {group:'commands',id:'add',role:'observer',success:47,denied:0,unchanged:0},
  ]};
  const panel=understanding(spec,zh);
  assert.doesNotMatch(panel.visible,/拒绝后数据未变|可见对照|不同身份/);
  const buttons=panel.all.filter(e=>e.tagName==='button' && 'aria-expanded' in e.attributes);
  buttons.find(b=>b.textContent.includes('撰写人') && b.textContent.includes('登记') && !b.textContent.includes('我的登记')).listeners.click();
  assert.match(panel.visible,/成功 2 次.*拒绝 1 次.*拒绝后数据未变/);
  assert.doesNotMatch(panel.visible,/成功 47 次/);
  buttons.find(b=>b.textContent.includes('我的登记')).listeners.click();
  assert.match(panel.visible,/不同身份.*同一条记录/);
  assert.match(panel.visible,/可见对照/);
  spec.verification.actions=[];
  const noReads=understanding(spec,en);
  noReads.all.find(e=>e.tagName==='button').listeners.click();
  assert.match(noReads.visible,/No matching check/);
});

function describedSpec() {
  const spec=specimen();
  spec.design={goal:'便于跟踪已登记的用量。',layout:'两栏说明',visual:'视觉说明',
    tasks:[{role:'writer',task:'登记用量并回看进度',commands:['add'],queries:['mine']}],
    flow:[{role:'writer',step:'记录用量',command:'add'},{role:'writer',step:'核对进度',query:'mine'}]};
  spec.verification={aligned:true,total:2,passed:2,actions:[{group:'queries',id:'mine',role:'writer',visible:1}]};
  return spec;
}

test('a product brief opens the exact current rule, with sources and measured evidence before voluntary location',t=>{
  const doc=dom(t),log=doc.add('div'), spec=describedSpec(), found=[];
  spec.contract.queries[0].roles=['observer','writer'];
  const kernel={current:spec,history:[],session:'same'};
  const locate=ref=>found.push(ref);
  renderKernelSummary(log,kernel,zh,locate);
  const panel=log.querySelector('[data-kernel-current]');
  assert.match(panel.visible,/跟踪已登记的用量.*撰写人.*登记用量并回看进度.*记录用量.*核对进度/);
  assert.doesNotMatch(panel.visible,/视觉说明|两栏说明|合计|只看有效|读到记录|已确认/);
  assert.equal(panel.querySelectorAll('[data-kernel-locate]').length,3);
  const flow=panel.all.find(e=>e.tagName==='button'&&e.textContent.includes('核对进度'));
  assert.equal(flow.type,'button');
  flow.listeners.click();
  assert.match(panel.visible,/读到记录 1 次.*只看有效/);
  assert.equal(panel.all.filter(e=>e.attributes['aria-expanded']==='true').length,1);
  assert.deepEqual(found,[]);
  const chosen=panel.querySelectorAll('[data-kernel-locate]').find(e=>e.parent.children[0].attributes['aria-expanded']==='true');
  chosen.listeners.click();
  assert.deepEqual(found,[{group:'queries',id:'mine',role:'writer'}]);
  panel.all.find(e=>e.tagName==='button'&&e.textContent.includes('登记用量并回看进度')).listeners.click();
  assert.match(panel.visible,/合计.*42/);
  assert.equal(found.length,1);
  assert.equal(ruleRows(spec).length,3);
  const enPanel=understanding(spec,en);
  assert.doesNotMatch(enPanel.visible,/跟踪|登记用量|核对进度/);
  assert.match(enPanel.visible,/writer.*add/i);
});

test('brief changes remain paired with their version and actual changed limits, with read-only history and safe fallback',t=>{
  const doc=dom(t),log=doc.add('div'), current=describedSpec(), preview=describedSpec();
  preview.design.goal='按新上限填写。';
  preview.contract.commands[0].input[0].max=9;
  preview.changes=diffRules(current,preview);
  const kernel={current,preview,session:'draft',history:[]}, live=()=>log.querySelector('[data-kernel-current]');
  renderKernelSummary(log,kernel,zh,()=>{});
  assert.match(live().visible,/预览.*新上限.*本次改变.*12.*9/);
  assert.doesNotMatch(live().visible,/跟踪已登记/);
  const old=log.querySelector('[data-kernel-history]');
  assert.match(old.textContent,/跟踪已登记/);
  assert.equal(old.querySelectorAll('[data-kernel-locate]').length,0);
  assert.equal(old.open,false);
  preview.design.flow[0].role='observer';
  renderKernelSummary(log,kernel,zh,()=>{});
  assert.doesNotMatch(live().textContent,/新上限|核对进度/);
  assert.match(live().visible,/本次改变.*12.*9/);
  delete kernel.preview;
  renderKernelSummary(log,kernel,zh,()=>{});
  assert.match(live().visible,/跟踪已登记/);
  delete current.design;
  renderKernelSummary(log,kernel,zh,()=>{});
  assert.match(live().visible,/撰写人.*登记.*合计/);
  assert.doesNotMatch(live().textContent,/跟踪已登记/);
});

test('personal pronouns do not turn into synthetic role names when choosing an identity',async()=>{
  const {trialIdentity}=await import('../../shared/studio/kernel-trial.js');
  assert.equal(trialIdentity('你','user-1',true),'用户 1');
  assert.equal(trialIdentity('我','user-2',true),'用户 2');
  assert.equal(trialIdentity('撰写人','writer-1',true),'撰写人甲');
  assert.equal(trialIdentity('撰写人','writer-2',true),'撰写人乙');
  assert.equal(trialIdentity('you','user-2',false),'User 2');
  assert.equal(trialIdentity('writer','writer-1',false),'writer 1');
});

test('a role missing from an otherwise valid brief still has its real action, and switching highlights without opening anything',async t=>{
  const doc=dom(t),log=doc.add('div'),picker=doc.add('select'),spec=describedSpec();
  picker.dataset.testid='kernel-actor';picker.value='writer-1';
  spec.contract.queries[0].roles=['writer','observer'];
  const kernel={current:spec,session:'one',history:[{...spec,number:1}],actors:[
    {id:'writer-1',roles:['writer']},{id:'observer-1',roles:['observer']}]};
  renderKernelSummary(log,kernel,zh,()=>assert.fail('a role switch cannot request location'));
  await Promise.resolve();
  const panel=log.querySelector('[data-kernel-current]');
  const current=()=>log.querySelectorAll('[data-kernel-task]').filter(line=>line.attributes['aria-current']==='true');
  assert.match(panel.visible,/旁观者.*我的登记/);
  assert.deepEqual(current().map(e=>e.dataset.kernelTask),['writer']);
  picker.value='observer-1';picker.listeners.change();
  assert.deepEqual(current().map(e=>e.dataset.kernelTask),['observer']);
  assert.doesNotMatch(panel.visible,/只看有效/);
  current()[0].listeners.click();
  const opened=panel.querySelectorAll('[data-kernel-locate]').filter(e=>e.parent.children[0].attributes['aria-expanded']==='true');
  assert.deepEqual(opened.map(e=>e.dataset.kernelLocateRole),['observer']);
  assert.doesNotMatch(panel.visible,/读到记录 1 次/);
  releaseKernelSummary(log);
  assert.equal(picker.listeners.change,undefined);
});

test('an unreachable first write is visible even if all seeded checks pass',t=>{
  dom(t);
  const spec=specimen();
  spec.verification={passed:5,total:5,aligned:true,actions:[]};
  spec.startEvidence={unreachable:['entry'],seeded:5,emptyWrites:0};
  const card=understanding(spec,zh);
  assert.match(card.visible,/首次使用.*创建/);
  assert.doesNotMatch(card.visible,/独立验收 5\/5/);
});

test('a single role with a single job shows actual actions below the goal, never a guessed inverse',t=>{
  dom(t);
  const spec=describedSpec();
  spec.contract.roles=['writer'];
  spec.design.tasks[0].task='登记、撤销和删除';
  const panel=understanding(spec,zh);
  assert.match(panel.visible,/撰写人.*登记.*我的登记/);
  assert.doesNotMatch(panel.visible,/撤销和删除/);
});
