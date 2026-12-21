import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lowerFormula } from '../gen/formula.mjs';
import { diffRules } from '../gen/change.mjs';
import { ruleRows, recordLabel, understanding, renderKernelSummary } from '../../agent-v1/ui/studio/kernel-understanding.js';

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
  assert.match(checked.visible,/独立验收.*3\/3/);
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

test('boolean choices and nested comparisons are displayed in business language',()=>{
  const spec=specimen();
  spec.contract.queries[0].where=['and',['in',['actor.hasRole','writer'],true,false],
    ['or',['lt',['row','qty'],9],['not',['eq',['row','status'],'inactive']]]];
  assert.doesNotMatch(ruleRows(spec)[1].condition,/\b(?:true|false)\b/);
  assert.match(ruleRows(spec)[1].condition,/数量.*9.*或.*进度/);
});
