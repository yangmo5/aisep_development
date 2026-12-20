import test from 'node:test';
import assert from 'node:assert/strict';
import {withUnifiedIntake} from '../server/core/unified-intake.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {jsonClone} from '../server/requirements/space/agents/workflow/contracts.mjs';
import {compileComposableRules,sameRepairContract} from '../server/core/composable-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {validateDraft} from '../server/requirements/space/drafting/draft-schema.mjs';

const spec=()=>({
 title:'作品送审',summary:'作者保存草稿，送审后评委查看',roles:['作者','评委'],
 tables:[{key:'works',label:'作品',read:['作者','评委'],fields:[
  {key:'title',type:'text',label:'作品名'}, {key:'author',type:'text',label:'提交者'},
  {key:'sent',type:'bool',label:'已送审',default:false},
 ],visibility:{authorField:'author',roleWhen:[{roles:['评委'],field:'sent',values:[true]}]}}],
 actions:[{key:'save',label:'保存草稿',roles:['作者'],inputs:[{key:'name',type:'text',label:'作品名'}],effects:[{op:'insert',table:'works',values:{title:'name',author:'actorId'}}]},
  {key:'send',label:'送审',roles:['作者'],inputs:[{key:'ref',label:'作品',type:'text',ref:'works'}],
   checks:[{when:'exists(works, w => w.id == ref && w.author == actorId && !w.sent)',message:'只能送审自己的草稿'}],
   effects:[{op:'update',table:'works',where:'id == ref',set:{sent:true}}]}],
 examples:[{name:'送审',steps:[{action:'save',input:{id:'one',name:'默片'},expect:'allowed'},{action:'send',input:{ref:'one'},expect:'allowed'}]}],
});
const text='保存作品草稿，只有作者本人能看到。送审后评委也可以看，其他作者一直看不到。';

test('an incompatible rules repair hands a plain JSON diagnostic to the full workflow without losing the reason',async()=>{
 const original=spec(),replacement=spec();
 original.tables[0].visibility={authorField:'author',whenTrue:"hasRole('评委') && sent"};
 replacement.tables[0].visibility={authorField:'author',wholeRoles:['评委'],whenTrue:'sent'};
 assert.equal(sameRepairContract(original,replacement),false);
 const responses=[original,replacement],seen=[];
 const api=withUnifiedIntake({modelClient:{async chat(messages){seen.push(messages);return {content:JSON.stringify({rules:responses.shift()})}}},
  prepareIntake:async packet=>jsonClone(packet.shortcut,'WORKFLOW_STORE_INVALID'),draft:async()=>assert.fail('unexpected draft')});
 const shortcut=await api.prepareIntake({text});assert.equal(seen.length,2);
 assert.match(shortcut.issues[0].message,/whenTrue/u);
 assert.deepEqual(shortcut.issues,JSON.parse(seen[1].at(-1).content).issues);
});
function mount(t,plan=spec()){
 const {draft}=compileComposableRules(text,plan);
 const {space,diagnostics}=compileDraft(draft);assert.deepEqual(diagnostics,[]);
 const dir=createTempDir('conditional-audience-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
 const read=()=>readPrototypeTrial(dir);let seq=0;
 const submit=body=>{const {version,revision}=read();return updatePrototypeTrial(dir,{},{requestId:`try.${++seq}`,version,expectedRevision:revision,...body})};
 const act=(name,input,status='allowed')=>{const before=read().worldHash;const after=submit({kind:'command',actionId:`action.rules.${name}`,input:Object.fromEntries(Object.entries(input).map(([k,v])=>[`rules.${name}.${k}`,v]))});
  assert.equal(after.last?.status,status,JSON.stringify(after.last));if(status==='denied')assert.equal(after.worldHash,before);return after};
 const as=(role,number=1)=>submit({kind:'role',roleId:`role.r${role}`,participant:number});
 const visible=()=>read().linkedRecords.tables[0].rows.map(r=>r.id).sort();
 return {as,act,visible,read};
}

test('owner OR (reader role AND status) follows a single selected record, not a shared title',t=>{
 const plan=spec();plan.roles.push('秘书');plan.tables[0].read.push('秘书');plan.tables[0].visibility.roleWhen[0].roles.push('秘书');
 const {as,act,visible,read}=mount(t,plan);as(1);act('save',{id:'x',name:'星'});act('save',{id:'y',name:'星'});
 assert.deepEqual(visible(),['x','y']);as(1,2);act('save',{id:'z',name:'星'});assert.deepEqual(visible(),['z']);
 as(2);assert.deepEqual(visible(),[]);as(3);assert.deepEqual(visible(),[]);
 as(1);act('send',{ref:'x'});assert.deepEqual(visible(),['x','y']);as(2);assert.deepEqual(visible(),['x']);as(3);assert.deepEqual(visible(),['x']);
 as(1,2);assert.deepEqual(visible(),['z']);act('send',{ref:'y'},'denied');assert.deepEqual(visible(),['z']);as(1);assert.deepEqual(visible(),['x','y']);
 assert.equal(read().flowCheck.status,'passed');
});

test('one trusted state field suffices for multiple visible stages; a reader cannot act before release',t=>{
 const plan=spec(),table=plan.tables[0];table.fields[2]={key:'state',label:'状态',type:'text',default:'草稿'};
 table.visibility.roleWhen=[{roles:['评委'],field:'state',values:['已送审','已处理']}];
 const send=plan.actions[1];send.checks=[];send.effects[0].set={state:"'已送审'"};
 plan.actions.push({...structuredClone(send),key:'finish',label:'评阅',roles:['评委'],effects:[{op:'update',table:'works',where:'id == ref',set:{state:"'已处理'"}}]});
 const {as,act,visible,read}=mount(t,plan);as(1);act('save',{id:'one',name:'卷'});act('save',{id:'two',name:'卷'});
 as(1,2);act('send',{ref:'one'},'denied');as(2);act('finish',{ref:'one'},'denied');assert.deepEqual(visible(),[]);
 as(1);act('send',{ref:'one'});as(2);assert.deepEqual(visible(),['one']);act('finish',{ref:'one'});assert.deepEqual(visible(),['one']);
 as(1,2);assert.deepEqual(visible(),[]);as(1);assert.deepEqual(read().linkedRecords.tables[0].rows.map(r=>[r.id,r.state]).sort(),[['one','已处理'],['two','草稿']]);
});

test('the new reader clause cannot leak through another branch, an unknown role or a user-entered owner',()=>{
 const {draft}=compileComposableRules(text,spec());const audience=draft.queries[0].audience;assert.equal(validateDraft(draft,{inputText:text}).valid,true);
 for(const broken of [{...audience,whenTrue:'sent'},{...audience,wholeRoles:['role.r2']},...[
  [],[{roles:[],field:'sent',values:[true]}],[{roles:['role.r2'],field:'missing',values:[true]}],
  [{roles:['role.r2'],field:'sent',values:['true']}],[{roles:['role.r2'],field:'sent',values:[]}],
  [{roles:['role.fake'],field:'sent',values:[true]}],null,
 ].map(roleWhen=>({...audience,roleWhen}))]){
  const copy=structuredClone(draft);copy.queries[0].audience=broken;
  assert.equal(validateDraft(copy,{inputText:text}).valid,false,JSON.stringify(broken));
 }
 const changed=spec();changed.tables[0].visibility.roleWhen[0].values=[false];assert.equal(sameRepairContract(spec(),changed),false);
 for(const kind of ['create','change']){const p=spec();if(kind==='create')p.actions[0].effects[0].values.author='name';else p.actions[1].effects[0].set.author='actorId';
  assert.throws(()=>compileComposableRules(text,p),/authorField|actorId/);}
});

test('legacy public-when-true and whole role inbox semantics are not silently changed',t=>{
 const plan=spec();plan.tables[0].visibility={authorField:'author',whenTrue:'sent',wholeRoles:['评委']};
 const {as,act,visible}=mount(t,plan);as(1);act('save',{id:'x',name:'星'});act('save',{id:'y',name:'星'});
 as(2);assert.deepEqual(visible(),['x','y']);as(1,2);assert.deepEqual(visible(),[]);as(1);act('send',{ref:'x'});as(1,2);assert.deepEqual(visible(),['x']);
});

test('the actual intake teaches role-scoped release and preserves it through draft compilation',async()=>{
 const requests=[];
 const api=withUnifiedIntake({modelClient:{async chat(messages){requests.push(messages);return {content:JSON.stringify({rules:spec()})}}},
  prepareIntake:async()=>assert.fail('unexpected fallback'),draft:async()=>assert.fail('unexpected draft')});
 const result=await api.prepareIntake({text});assert.equal(requests.length,1);
 const guide=requests[0].map(m=>m.content).join('\n');
 assert.ok(guide.includes('"roleWhen":[{"roles":') && guide.includes('whenTrue') && guide.includes('ALL readers'));
 const prepared=await api.draft({text,sourceBundle:{userMessages:[text]}});
 assert.equal(prepared.draftHash,result.receipt.draftHash);
 assert.deepEqual(prepared.draft.queries[0].audience.roleWhen,[{roles:['role.r2'],field:'sent',values:[true]}]);
});

test('malformed reader declarations fail before creating a non-JSON draft',()=>{
 for(const patch of [{field:undefined},{field:'author'},{roles:[['评委']]},{values:[1]},{values:[null]},{values:[undefined]}]){
  const p=spec();Object.assign(p.tables[0].visibility.roleWhen[0],patch);
  assert.throws(()=>compileComposableRules(text,p),/roleWhen|role|visibility/i,JSON.stringify(patch));
 }
});

test('descriptive rule symbols round trip at the expression limit, including compound input IDs',()=>{
 const plan=spec();
 const key='resultOnlyAfterProcessing',limit='x'.repeat(48),act='save'.padEnd(48,'M');
 plan.invariants=[{key,label:'作者不能为空',when:'every(works, r => nonBlank(r.author))'}];
 const create=plan.actions[0];create.key=act;create.inputs[0].key=limit;create.effects[0].values.title=limit;
 const step=plan.examples[0].steps[0];step.action=act;step.input[limit]=step.input.name;delete step.input.name;
 const {draft}=compileComposableRules(text,plan);
 assert.equal(draft.invariants[0].id,'invariant.rules.'+key);
 assert.equal(draft.actions[0].inputFields.some(i=>i.id===`rules.${act}.${limit}`),true);
 assert.deepEqual(compileDraft(draft).diagnostics,[]);
 const copy=structuredClone(plan);copy.invariants[0].key='inv1';assert.equal(sameRepairContract(plan,copy),false);
 plan.invariants[0].key='x'.repeat(49);assert.throws(()=>compileComposableRules(text,plan),/Invalid invariant key/);
});

test('a role can have two actual handlers; selected updates and deletes without a ref still respect visibility',t=>{
 const p=spec();p.tables[0].visibility.wholeRoles=[];p.tables[0].fields.push({key:'verdict',label:'评语',type:'text',default:''});
 const raw={roles:['评委'],inputs:[{key:'which',type:'text',label:'编号'}]};
 p.actions.push({...raw,key:'note',label:'标记',effects:[{op:'update',table:'works',where:'id == which',set:{verdict:"'入选'"}}]},
  {...raw,key:'drop',label:'移出',effects:[{op:'delete',table:'works',where:'id == which'}]});
 const {as,act,visible,read}=mount(t,p);as(1);act('save',{id:'a',name:'山'});act('save',{id:'b',name:'山'});
 for(const n of [1,2]){as(2,n);assert.deepEqual(visible(),[]);for(const op of ['note','drop'])act(op,{which:'a'},'denied');}
 as(1);act('send',{ref:'b'});as(2);assert.deepEqual(visible(),['b']);as(2,2);act('note',{which:'b'});
 as(2);assert.equal(read().linkedRecords.tables[0].rows[0].verdict,'入选');as(1,2);assert.deepEqual(visible(),[]);as(1);
 assert.deepEqual(read().linkedRecords.tables[0].rows.map(r=>[r.id,r.verdict]).sort(),[['a',''],['b','入选']]);
 as(2);act('drop',{which:'a'},'denied');act('drop',{which:'b'});as(1);assert.deepEqual(visible(),['a']);
 assert.equal(read().flowCheck.status,'passed');
});

test('a separate referenced action cannot use a draft ahead of its release; multiple roles can start at different stages',t=>{
 const p=spec();p.roles.push('策展人');const works=p.tables[0];works.read.push('策展人');
 works.fields.push({key:'phase',label:'阶段',type:'text',default:'准备'});
 works.visibility.roleWhen.push({roles:['策展人'],field:'phase',values:['入选','展览','完成']});
 p.tables.push({key:'notes',label:'评语',read:['评委'],fields:[{key:'work',label:'作品号',type:'text',ref:'works'}]});
 p.actions.push({key:'note',label:'登记',roles:['评委'],inputs:[{key:'which',type:'text',label:'作品',ref:'works'}],
  effects:[{op:'insert',table:'notes',values:{work:'which'}}]});
 const {as,act,visible}=mount(t,p);as(1);act('save',{id:'a',name:'山'});as(2);act('note',{id:'n1',which:'a'},'denied');
 as(1);act('send',{ref:'a'});as(2);assert.deepEqual(visible(),['a']);act('note',{id:'n1',which:'a'});as(3);assert.deepEqual(visible(),[]);
});

// A change of reader is not the same thing as adding another reader.
function inbox({assigned=false,retain=false}={}){
 const plan=spec();const tab=plan.tables[0];
 tab.visibility={wholeRoles:['评委'],roleWhen:[{roles:['作者'],field:'sent',values:[false]}],
   ...(assigned?{holderField:'handler'}:{}),...(retain?{authorField:'author'}:{})};
 tab.fields.push({key:'handler',type:'text',label:'接手人',default:''});
 const [save,claim]=plan.actions;claim.label='接手';claim.checks=[{when:'exists(works, w => w.id == ref && w.author != actorId && !w.sent)',message:'需另一人接手'}];
 claim.effects[0].set={sent:true,handler:'actorId'};
 plan.actions.push({key:'release',label:'重新公开',roles:['评委'],inputs:[{key:'ref',type:'text',ref:'works',label:'记录'}],
   checks:[{when:'find(works,x => x.id == ref).sent',message:'未接手'}],effects:[{op:'update',table:'works',where:'id == ref',set:{sent:false,handler:"''"}}]});
 Object.assign(plan.examples[0].steps[0],{actor:'creator'});Object.assign(plan.examples[0].steps[1],{actor:'delegate'});return plan;
}
test('a role audience can close to all former participants including the author; another row remains readable',t=>{
 const {as,act,read,visible}=mount(t,inbox());as(1);act('save',{id:'a',name:'同题'});act('save',{id:'b',name:'同题'});
 act('send',{ref:'a'},'denied');as(1,2);assert.deepEqual(visible(),['a','b']);act('send',{ref:'a'});assert.deepEqual(visible(),['b']);
 as(1);assert.deepEqual(visible(),['b']);act('send',{ref:'a'},'denied');as(2);assert.deepEqual(visible(),['a','b']);act('release',{ref:'a'});
 for(const i of [1,2]){as(1,i);assert.deepEqual(visible(),['a','b'])}assert.equal(read().flowCheck.status,'passed');
});
test('taking a case grants only the current actor access; keeping the creator is an independent decision',t=>{
 for(const retain of [true,false]){
  const {as,act,visible}=mount(t,inbox({assigned:true,retain}));as(1);act('save',{id:'a',name:'同名'});act('save',{id:'b',name:'同名'});
  as(1,2);act('send',{ref:'a'});assert.deepEqual(visible(),['a','b']);as(1);assert.deepEqual(visible(),retain?['a','b']:['b']);
  as(2);assert.deepEqual(visible(),['a','b']);act('release',{ref:'a'});as(1);assert.deepEqual(visible(),['a','b']);
 }
});
test('conditional ownership accepts only a recorded participant, never an arbitrary text field or reviewer name',()=>{
 for(const bad of [p=>p.actions[0].effects[0].values.handler='name',p=>p.actions[1].effects[0].set.handler='ref',
   p=>p.tables[0].visibility.holderField='sent',p=>p.tables[0].visibility.holderField='id',p=>p.tables[0].visibility.holderField='author',
   p=>p.tables[0].visibility.roleWhen[0]={roles:['作者'],field:'handler',values:['abc']},p=>p.tables[0].visibility.roleWhen=[]]){
  const p=inbox({assigned:true,retain:true});bad(p);assert.throws(()=>compileComposableRules(text,p),/holderField|actorId|roleWhen|visibility/);
 }
 const {draft}=compileComposableRules(text,spec());draft.queries[0].audience={actorFields:[],wholeRoles:[]};assert.equal(validateDraft(draft,{inputText:text}).valid,false);
});
