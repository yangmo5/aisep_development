import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {withUnifiedIntake} from '../server/core/unified-intake.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {changeSurface} from '../server/core/surface-change.mjs';

export async function interactiveTrial(t,text,design){
  const workflow=withUnifiedIntake({modelClient:{chat:async()=>({content:JSON.stringify({tool:design})})},prepareIntake:async()=>({fallback:true})},{});
  const intake=await workflow.prepareIntake({text});assert.equal(intake.fallback,undefined,'need an executable native tool');
  const built=await workflow.draft({text,sourceBundle:{userMessages:[text]}});assert.ok(built.validation.ok);
  const result=compileDraft(built.draft);assert.ok(result.space,JSON.stringify(result.diagnostics));
  const dir=createTempDir('native-interaction-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,result.space);
  const state=()=>readPrototypeTrial(dir),act=payload=>{const {version,revision}=state();return updatePrototypeTrial(dir,{}, {version,expectedRevision:revision,requestId:randomUUID(),...payload});};
  const role=id=>act({kind:'role',roleId:id});role('role.owner');
  const op=(name,values)=>act({kind:'command',actionId:'action.interaction.'+name,input:Object.fromEntries(Object.entries(values).map(([k,v])=>[name+'.'+k,v]))});
  function deny(name,values){const before=state(),next=op(name,values);assert.equal(next.last.status,'denied');assert.equal(next.worldHash,before.worldHash);}
  function save(name,values){const next=op(name,values);assert.equal(next.last.status,'allowed',name);return next.surface;}
  async function revise(text,rule){const before=state(),{revision,hash}=before.working,working={revision,hash};const params={projectId:'trial',modelClient:{chat:async()=>({content:JSON.stringify(rule)})}};
    const {receipt}=await changeSurface(dir,{mode:'preview',working,text},params);assert.equal(state().working.hash,hash);
    await changeSurface(dir,{mode:'adopt',working,text,requestId:'test.'+randomUUID(),receipt},params);
    const after=state();assert.notEqual(after.working.hash,hash);assert.equal(after.worldHash,before.worldHash);return after.surface;}
  return {dir,role,state,deny,save,revise,act};
}

test('image notes are linked to independent versions, use bounded coordinates and preserve archived remarks',async t=>{
  const {state,save,deny,revise}=await interactiveTrial(t,'在不同版本的施工平面图上圈出问题，写备注。',{kind:'markup',title:'平面图复核',versions:true});
  const image={id:'a',name:'draft.png',digest:'aaa',width:800,height:400,project:'新楼',note:''};
  save('source',image);save('source',{...image,id:'b',digest:'bbb'});deny('source',image);
  const note={id:'p',source:'a',x:2500,y:5000,w:0,h:0,color:'red',text:'保留通道',time:'2026-12-15T08:00:00Z'};
  deny('mark',{...note,source:'missing'});deny('mark',{...note,x:9999,w:2,h:1});deny('mark',{...note,text:'  '});
  save('mark',note);save('mark',{...note,id:'q',source:'b',x:0,w:1500,h:500});deny('mark',note);
  save('status',{id:'p',status:'done',time:'2026-12-15T08:01:00Z'});
  const updated=await revise('隐藏已处理的意见，可以再看。',{hideResolved:true});assert.ok(updated.plan.hideResolved);
  assert.deepEqual(updated.marks.map(r=>[r.source,r.id,r.x,r.status]),[['a','p',2500,'done'],['b','q',0,'open']]);
  save('archive',{id:'a'});deny('archive',{id:'a'});deny('mark',{...note,id:'r'});deny('status',{id:'p',status:'open',time:note.time});
  assert.equal(state().surface.marks.length,2);assert.deepEqual(state().surface.rows.map(r=>r.archived),[true,false]);
});

test('two local photographs can be compared without claiming that originals are saved',async t=>{
  const {save,deny,revise}=await interactiveTrial(t,'Compare two before/after photographs using a draggable divider.',{kind:'compare',title:'Compare photos'});
  const values={id:'p',left:'original',right:'edited',position:25};save('pair',values);deny('pair',{...values,id:'q',position:105});
  const current=await revise('Swap the sides as well.',{swap:true});assert.equal(current.plan.swap,true);assert.equal(current.rows[0].position,25);
});

test('tabular imports use exact text keys, reject one duplicate atomically and retain both sources after a rule change',async t=>{
  const {state,revise,save,deny}=await interactiveTrial(t,'用编号对照两份清单的金额，编号保留前导零。',{kind:'reconcile',title:'账单核对',left:'账单',right:'收款',key:'编号'});
  const row={id:'a',batchId:'batch',side:'left',ordinal:1,token:'01',value:'10',amount:1000};
  save('line',row);deny('line',{...row,id:'b'});save('line',{...row,id:'b',token:'1',ordinal:2});save('line',{...row,id:'c',side:'right'});
  assert.deepEqual(state().surface.rows.map(r=>r.token),['01','1','01']);
  const next=await revise('只下载差额和单边的明细',{exportDifferences:true});assert.ok(next.plan.exportDifferences);assert.equal(next.rows.length,3);
});
test('merge and printable sheets allow independent versions and duplicate printed names',async t=>{
  for(const plan of [{kind:'merge',key:'原文',value:'译文'},{kind:'cards',key:'姓名',value:'部门',perPage:4}]){
    const cards=plan.kind==='cards',tool=await interactiveTrial(t,cards?'一张 A4 纸排 4 位的桌签':'两份原文表合并，手选译文。',{...plan,title:'资料'});
    const row={id:'a',batchId:'one',side:'left',ordinal:1,token:'张',value:'青',amount:0};
    tool.save('line',row);tool.deny('line',{...row,id:'e',token:'   '});
    if(cards)tool.save('line',{...row,id:'b',ordinal:2,value:'乙'});
    else tool.deny('line',{...row,id:'b',ordinal:2,value:'乙'});
    const rule=cards?'singlePrint':'addOnly';const next=await tool.revise(cards?'挑一张打印':'只合并新增的',{[rule]:true});assert.ok(next.plan[rule]);
  }
});

test('proportional quantities retain their base scale and independent positive targets',async t=>{
 const {save,deny,revise}=await interactiveTrial(t,'按目标份数调整材料表。',{kind:'scale',title:'调整材料',item:'原料',unit:'克',basis:'份数'});
 const item={id:'a',batchId:'A',ordinal:1,label:'油',quantity:7500000,base:8,target:5};
 deny('part',{...item,target:0});save('part',item);deny('part',{...item,id:'b'});
 const after=await revise('同时试看两种份数',{compareTargets:true});assert.ok(after.plan.compareTargets);assert.equal(after.rows[0].quantity,7500000);
});
test('a largest-remainder tie rule can change on drafts while confirmed allocations stay fixed',async t=>{
 const {save,deny,revise}=await interactiveTrial(t,'广告费按曝光量拆分，整分，最大余数，平局先登记优先。',{kind:'apportion',title:'分摊',item:'渠道',unit:'次',basis:'曝光量',tie:'first'});
 const part={id:'a',batchId:'A',ordinal:1,label:'南',quantity:1,base:1,target:1000};
 deny('part',{...part,quantity:0});deny('settle',{id:'bad',firstId:'a',last:false});save('part',part);
 save('part',{...part,id:'b',label:'北',ordinal:2});deny('settle',{id:'B',firstId:'a',last:false});
 save('settle',{id:'A',firstId:'a',last:false});deny('part',{...part,id:'c',ordinal:3});
 save('part',{...part,id:'d',batchId:'B'});const after=await revise('没结算的记录尾分平局改给最后一个',{lastFirst:true});
 assert.ok(after.plan.lastFirst);assert.deepEqual(after.locks,[{id:'A',firstId:'a',last:false}]);
});

test('elapsed time splits across midnight and only explicit in-range, non-overlapping breaks reduce totals',async t=>{
 const {save,deny,revise}=await interactiveTrial(t,'想按自然日记工作时长，跨过零点。',{kind:'elapsed',title:'工时记录'});
 deny('period',{id:'p',start:1350,end:1234});save('period',{id:'p',start:1350,end:1515});
 const after=await revise('扣掉对应的休息时间',{breaks:true});assert.ok(after.plan.breaks);
 const pause={id:'r',parent:'p',start:1455,end:1485};deny('pause',{...pause,parent:'missing'});deny('pause',{...pause,start:100});
 save('pause',pause);deny('pause',{...pause,id:'r2'});const next=save('pause',{...pause,id:'r3',start:1485,end:1490});assert.equal(next.rows.length,3);
});
test('ranked games can be corrected in place only after an accepted change',async t=>{
 const {save,deny,revise,state}=await interactiveTrial(t,'每周比赛要算排名，胜平负积分 3、1、0，平分用净胜分。',{kind:'standings',title:'每周积分',points:[3,1,0]});
 const first={id:'A',home:'a',away:'b',left:2,right:0};deny('game',{...first,away:'a'});save('game',first);
 assert.ok(!state().operations?.some(x=>x.id==='action.interaction.correct'));
 const after=await revise('可以修正原来比分',{corrections:true});assert.ok(after.plan.corrections);
 deny('correct',{id:'missing',left:0,right:1});deny('correct',{id:'A',left:0,right:-1});
 assert.deepEqual(save('correct',{id:'A',left:0,right:1}).rows,[{...first,left:0,right:1}]);
});
test('repeated items in an ordered list have independent persistent identities',async t=>{
 const {save,deny,revise}=await interactiveTrial(t,'展出顺序可以移动，同一幅作品可以被重复展示。',{kind:'sequence',title:'展出安排',item:'作品',group:'展览'});
 const x={id:'a',series:'one',batchId:'b1',sequence:1,ref:'o1',ordinal:1,label:'河',note:'开场'};
 save('entry',x);deny('entry',{...x,id:'b',ordinal:2});save('entry',{...x,id:'b',ref:'o2',ordinal:2,note:'谢幕'});
 const after=await revise('下一场可以复制',{copyList:true});assert.ok(after.plan.copyList);assert.equal(after.rows.length,2);
});

import {validateNewRecurringQuestions} from '../server/requirements/space/hci/recurring-clarification.mjs';
import {isUnifiedQuestion} from '../server/core/unified-intake.mjs';
test('every native follow-up passes real question validation and has a matching continuation',async()=>{
 for(const kind of ['grid','reconcile','cards','apportion','standings','assemble','nest','worksheet','claim','observations']){
  const modelClient={chat:async()=>({content:JSON.stringify({[kind==='grid'?'allocation':'tool']:{kind}})})};
  const flow=withUnifiedIntake({modelClient,prepareIntake:async()=>({fallback:true})},{});
  const text='我的需求还需要一个关键参数。';const result=await flow.prepareIntake({text});
  assert.equal(result.questions.length,1);assert.equal(isUnifiedQuestion(result.questions[0].id),true);
  validateNewRecurringQuestions(result.questions,text);
 }
});

test('lot splitting records every package atomically, rejects insufficient stock and returns a package only to its origin once',async t=>{
 const {state,save,deny,revise,act}=await interactiveTrial(t,'每件都有来源批次，单独打包并记重量。',{kind:'split',title:'分装追溯',source:'原批',item:'包',unit:'克'});
 save('lot',{id:'A',name:'花',initial:1000});save('lot',{id:'B',name:'花',initial:1000});
 const pack=(id,n)=>({id,lot:'A',quantity:n});const before=state().worldHash;
 const rejected=act({kind:'command',actionId:'action.interaction.pack',batch:[pack('err1',700),pack('err2',400)].map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>['pack.'+k,v])))});
 assert.equal(rejected.last.batch.failedRow,2);assert.equal(rejected.worldHash,before);for(const id of ['P1','P2','P3'])save('pack',pack(id,200));deny('pack',pack('P4',401));
 const after=await revise('破包可以退回原批',{returnPack:true});assert.equal(after.packs.length,3);
 assert.deepEqual(save('restore',{id:'P2'}).rows.map(x=>x.remaining),[600,1000]);deny('restore',{id:'P2'});deny('restore',{id:'unknown'});
});
test('an adopted assembly recipe checks all material quantities atomically and reverses exactly the assembled quantities',async t=>{
 const {save,deny,revise}=await interactiveTrial(t,'每份两颗螺钉、一个面板和三个脚垫，装配时扣库存。',{kind:'assemble',title:'装配',item:'组件',parts:[{name:'螺钉',units:2},{name:'面板',units:1},{name:'脚垫',units:3}]});
 save('stock',{id:'A',q1:10,q2:4,q3:8});const change=quantity=>({id:'A',quantity});deny('build',change(3));
 assert.deepEqual(save('build',change(2)).rows,[{id:'A',q1:6,q2:2,q3:2,finished:2}]);deny('build',change(1));
 await revise('拆回一套，退回各项材料',{disassemble:true});deny('unbuild',change(3));
 assert.deepEqual(save('unbuild',change(1)).rows,[{id:'A',q1:8,q2:3,q3:5,finished:1}]);
});


test('a reader cannot read private edits; restore creates an editable draft without changing published snapshots',async t=>{
 const {role,state,save,deny,revise}=await interactiveTrial(t,'手册发布后保留旧版，编辑手动发布，读者只读发布内容。',{kind:'editions',title:'手册版本',item:'手册'});
 save('draft',{id:'v1',title:'发行稿',body:'旧版'});save('publish',{id:'first',draftId:'v1'});save('draft',{id:'v2',title:'暂存的内部稿件',body:'内部'});
 role('role.reader');const pub=state();assert.equal(pub.surface.drafts,undefined);assert.equal(JSON.stringify(pub).includes('暂存的内部稿件'),false);assert.deepEqual(pub.surface.rows.map(x=>x.title),['发行稿']);
 deny('draft',{id:'x',title:'试写',body:''});role('role.owner');save('publish',{id:'second',draftId:'v2'});
 const after=await revise('从旧版恢复成新草稿。',{restoreDraft:true});assert.ok(after.plan.restoreDraft);
 deny('fork',{id:'bad',edition:'missing'});const fork=save('fork',{id:'v3',edition:'first'});assert.equal(fork.drafts.at(-1).title,'发行稿');assert.deepEqual(fork.rows,after.rows);
});
test('two independent scorers see only their own score and the host gets only completed aggregates',async t=>{
 const {save,state,role,deny,revise}=await interactiveTrial(t,'评审员独立给每个设计评分，互不可见。',{kind:'blindScore',title:'双人评审',item:'设计',judges:2});
 save('register',{id:'X',title:'原型甲'});role('role.first');save('first',{id:'X',score:71});deny('first',{id:'X',score:85});
 role('role.second');const other=state();assert.equal(other.surface.first,undefined);assert.equal(JSON.stringify(other).includes('"first.score":71'),false);
 assert.equal(other.surface.results,undefined);deny('first',{id:'X',score:100});role('role.owner');assert.deepEqual(state().surface.results,[]);
 role('role.second');save('second',{id:'X',score:86});role('role.owner');const result=state().surface;assert.deepEqual(result.results,[{id:'X',sum:157,gap:15,complete:true}]);assert.equal(result.first,undefined);assert.equal(result.second,undefined);
 const after=await revise('分差超过 10 分时提示复核',{reviewAbove:10});assert.equal(after.plan.reviewAbove,10);assert.deepEqual(after.results,result.results);
});

test('rectangle placement enforces a single gap on overlapping projections, corner contacts, immutable dimensions and individual locking',async t=>{
 const {save,deny,revise}=await interactiveTrial(t,'在图板上拖动矩形，旋转后固定左上角。',{kind:'nest',title:'矩形布局',item:'图块',unit:'毫米',spacing:'gap'});
 save('board',{id:'b',width:1000,height:500,gap:5,inset:10});
 for(const id of ['a','b','c'])save('piece',{id,board:'b',name:'零件',width:400,height:200});
 const move=(id,x,y)=>({id,x,y,width:400,height:200});
 deny('place',move('a',9,10));save('place',move('a',10,10));deny('place',move('b',412,10));save('place',move('b',415,10));
 deny('place',move('b',300,100));deny('place',{...move('b',415,10),width:50});
 const after=await revise('可以锁住单件位置，解锁后再移',{locking:true});assert.ok(after.plan.locking);
 save('lock',{id:'b',value:true});deny('place',move('b',460,10));deny('discard',{id:'b'});
 save('lock',{id:'b',value:false});save('place',{id:'b',x:415,y:10,width:200,height:400});save('discard',{id:'b'});
 const last=save('place',move('c',410,210));assert.equal(last.pieces[1].removed,true);assert.equal(last.pieces[2].x,410);
});
test('zero-clearance rectangles may share an edge, not an interior; snapping is a separate opt-in rule',async t=>{
 const {save,deny,revise}=await interactiveTrial(t,'矩形拖到板上，允许贴边。',{kind:'nest',title:'布局',item:'零件',unit:'mm',spacing:'touch'});
 save('board',{id:'b',width:1200,height:800,gap:0,inset:0});
 for(const id of ['a','b'])save('piece',{id,board:'b',name:'零件',width:500,height:300});
 const place=(id,x)=>({id,x,y:0,width:300,height:500});save('place',place('a',0));save('place',place('b',300));deny('place',place('b',250));
 const result=await revise('可以打开自动贴边，5毫米以内。',{snap:5});assert.equal(result.plan.snap,5);assert.equal(result.pieces[1].x,300);
});

test('a clarification restates its required field and only the applicable tool, without irrelevant alternatives',async()=>{
 let prompt='';const design={kind:'nest',title:'Equipment layout',unit:'mm',item:'case'};
 const wf=withUnifiedIntake({modelClient:{chat:async([sys])=>{prompt=sys.content;return {content:JSON.stringify({tool:design})}}}},{});
 const original='Drag rectangular cases on a storage shelf.',answer='Cases may share edges and corners. Rotate about top left.';
 const {questions:[q]}=await wf.prepareIntake({text:original});design.spacing='touch';
 const sourceBundle={userMessages:[{id:'source.user.1',text:original},{id:'source.user.intakeAnswers',text:answer}],knowledge:[{id:'knowledge.intake.questions',text:q.text,applicability:{answerSourceId:'source.user.intakeAnswers',entries:[{questionId:q.id}]}}]};
 const built=await wf.draft({text:original+'\n'+answer,sourceBundle});assert.ok(built.validation.ok);
 assert.ok(prompt.includes('"kind":"nest"'));assert.ok(!prompt.includes('"kind":"merge"'));assert.match(prompt,/required.+spacing/i);
});

test('a model-designed estimator enforces numeric rules on every save and edit and can add a summary without rewriting records',async t=>{
 const spec={kind:'worksheet',title:'Wrapping',inputs:[{key:'w',label:'Width',min:0.001},{key:'off',label:'Cutout',min:0},{key:'width',label:'Per roll',min:0.001}],outputs:[{key:'net',label:'Material',formula:'w-off',unit:'m',digits:2},{key:'rolls',label:'Rolls',formula:'ceil(net/width)',digits:0}],checks:[{condition:'off<=w',message:'Cutout is wider than the roll'}]};
 const {save,deny,revise}=await interactiveTrial(t,'Estimate wrapping material and the rolls needed after cutouts.',spec);
 const purchase={id:'a',name:'One',w:23100,off:3100,width:2000};const before=save('run',purchase);deny('run',{...purchase,id:'b',off:24000});deny('edit',{...purchase,width:0});
 const after=await revise('Count and sum the material for selected entries',{sum:'net'});assert.deepEqual(after.rows,before.rows);
 save('switch',{id:'a',value:true});assert.equal(save('edit',{...purchase,off:1000}).rows[0].switched,true);
});
test('confirmed material calculations preserve prior runs, count stock before future purchases and disallow retroactive consumption',async t=>{
 const spec={kind:'worksheet',title:'Paving',inputs:[{key:'w',label:'Area',min:0.001},{key:'pack',label:'Area per pack',min:0.001}],outputs:[{key:'qty',label:'Area needed',formula:'w*1.05',unit:'m2',digits:2},{key:'boxes',label:'Packs',formula:'ceil(qty/pack)',digits:0}],checks:[]};
 const {save,deny,revise}=await interactiveTrial(t,'Estimate paving materials and round up boxes.',spec);
 const purchase={id:'a',name:'One',w:20000,pack:5000};const before=save('run',purchase);
 const after=await revise('Use remaining stock before purchase',{deduct:[{value:'qty',pack:'pack',count:'boxes'}]});assert.deepEqual(after.rows,before.rows);
 const count={id:'b',balance1:1000};deny('credit',{...count,balance1:-1});save('credit',count);const result=save('run',{...purchase,id:'c'});assert.equal(result.rows.length,3);deny('edit',{...purchase,id:'c',w:1000});
});

test('multi-step estimator decisions belong to the worksheet before a read-only collection visualization',async()=>{
 let prompt='';const wf=withUnifiedIntake({modelClient:{chat:async([sys])=>{prompt=sys.content;return {content:JSON.stringify({tool:{kind:'worksheet',title:'Roofing'}})}}}},{});
 const q=await wf.prepareIntake({text:'Calculate the square footage of a roof and the number of packs I need.'});
 assert.equal(q.questions[0].id,'worksheet-rules');assert.ok(prompt.indexOf('"kind":"worksheet"')<prompt.indexOf('"interaction"'));
});

test('the claimant is a server identity. Other workers cannot take over or submit. Review returns to the same worker',async t=>{
 const spec={kind:'claim',title:'Proof edits',item:'correction',author:'Reviewer',worker:'Typesetter',prefix:'ED',levels:['Stop','Major','Minor'],area:'Section',detail:'Reproduction',edition:'Revision',decision:'keep'};
 const {role,act,deny,save,revise}=await interactiveTrial(t,'Report, claim and revise page proofs. Only reviewers may close.',spec);
 const entry={id:'ed1',title:'Heading',area:'I',level:'Major',detail:'Line 3',edition:'1.0',by:'Chris',date:'2026-12-16'};
 save('report',entry);role('role.worker');save('claim',{id:'ed1',event:'claimed',by:'Pat'});
 act({kind:'role',roleId:'role.worker',participant:2});deny('claim',{id:'ed1',event:'takeover',by:'Alex'});
 const work={id:'ed1',event:'first',body:'Done',edition:'1.1'};deny('submit',work);role('role.worker');save('submit',work);
 const approve={id:'ed1',event:'review',by:'Pat',edition:'1.1',reason:'',passed:true};deny('review',approve);role('role.owner');deny('review',{...approve,by:'Chris',passed:false});
 const sentBack=save('review',{...approve,by:'Chris',passed:false,reason:'One more change'});assert.equal(sentBack.rows[0].assignee,'Pat');assert.equal(sentBack.rows[0].status,'returned');
 role('role.worker');save('submit',{...work,event:'second',edition:'1.2'});role('role.owner');const after=await revise('Open weight Stop 3, Major 2, Minor 1',{weights:[3,2,1]});assert.equal(after.events.length,4);
 const end=save('review',{...approve,event:'final',by:'Chris',edition:'1.2'});assert.equal(end.rows[0].status,'closed');assert.equal(end.events.length,5);deny('review',approve);
});
test('grouped review counts only accepted entries, keeps distinct groups and enforces duplicates before and after closing intake',async t=>{
 const spec={kind:'observations',title:'Surveys',item:'Object',author:'Recorder',reviewer:'Verifier',manager:'Lead',group:'Campaign',segment:'Route',unit:'units',decision:'reject'};
 const {role,save,deny,revise}=await interactiveTrial(t,'Submit counts in groups for independent review, rejecting duplicates.',spec);
 const batch={id:'a',name:'March',segment:'B'};save('group',batch);save('group',{...batch,id:'b',segment:'C'});role('role.author');
 const row={id:'1',batch:'a',at:1090,title:'Object one',quantity:2,by:'Sam',note:''};deny('observe',{...row,at:1440});save('observe',row);deny('observe',{...row,id:'2',quantity:4});save('observe',{...row,id:'2',batch:'b'});
 const check={id:'1',by:'Morgan',passed:true,reason:''};deny('verify',check);role('role.reviewer');deny('verify',{...check,by:'Sam'});save('verify',check);
 role('role.author');save('observe',{...row,id:'3',at:1130});role('role.owner');await revise('Close a route to new submissions, retain pending decisions',{closeIntake:true});
 save('close',{id:'a'});role('role.author');deny('observe',{...row,id:'4',at:1111});role('role.reviewer');deny('verify',{...check,id:'3',passed:false});const result=save('verify',{...check,id:'3'});assert.equal(result.rows[2].status,'accepted');
});

import {withProcessIntake} from '../server/core/process-intake.mjs';
test('the short workflow path also offers a grouped verification question before flattening submissions',async()=>{
 const client={chat:async()=>({content:JSON.stringify({clarify:'observations'})})};
 const result=await withProcessIntake({modelClient:client,prepareIntake:async()=>({fallback:true})},{unified:true}).prepareIntake({text:'现场员提交每次活动的收集记录，复核员复核。'});
 assert.equal(result.questions?.[0]?.id,'grouped-verification');
});
test('a numbering prefix supplied with its separator has one separator',async t=>{
 const flow=await interactiveTrial(t,'Design review tickets.',{kind:'claim',title:'Design',item:'Item',author:'Lead',worker:'Designer',prefix:'ART-',levels:['P1','P2'],area:'Area',detail:'Detail',edition:'Edition',decision:'keep'});
 assert.equal(flow.state().surface.plan.prefix,'ART');
});

test('an overlong generated display title does not lose a valid specification or the source clauses',async t=>{
 const title='Artwork intake ('+'a very long subtitle about the review policy and allocation of updates'+')';
 const flow=await interactiveTrial(t,'Move rectangles on the sheet. Touching is allowed.',{kind:'nest',title,spacing:'touch',item:'Block',unit:'mm'});
 assert.equal(flow.state().title,'Artwork intake');
});

test('unambiguous misplaced clarification field is bound once, conflicting supplied controls never silently merge',async()=>{
 const text='Review corrections on a design.';const tool={kind:'claim',title:'Corrections',item:'Request',author:'Reporter',worker:'Designer',prefix:'ART-',levels:['P1','P2'],area:'Area',detail:'Detail',edition:'Edition'};
 function run(plan){const flow=withUnifiedIntake({modelClient:{chat:async()=>({content:JSON.stringify(plan)})},prepareIntake:async()=>({fallback:true})},{});return flow.prepareIntake({text});}
 assert.equal((await run({tool,decision:'keep'})).questions?.length,0);
 assert.ok((await run({tool:{...tool,decision:'keep'},decision:'transfer'})).fallback);
});
