import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceBatch,authorizationMatches,localBuildReady} from '../ui/space/review-scope.js';
const working={revision:3,hash:'review-v3'};
const view={ok:true,working,basisHash:'initial',sourceClassifications:{},
  access:{ok:true,entries:[{name:'留言',roleNames:['学生'],basis:{operationId:'query.board',access:'restricted',roleIds:['student']},status:'requires_confirmation',visibility:{op:'literal',value:true}}],basisHash:'access-1',historyHash:'history-1'},
  sources:[{id:'word.1',source:'我需要一个班级留言板',status:'pending_review',plans:[{mappings:[{objectId:'query.board'}]}]}],
  permissions:[{operationId:'query.board'}],capabilityIds:['view'],expectations:{rows:[{reviewable:false}]}};
const args={summary:view,local:true,working,scope:()=> '全部留言',get:()=>undefined};
function authorized(){const after=structuredClone(view);after.basisHash='rechecked';after.access.entries[0].status='confirmed';after.access.entries[0].prior={id:'new'};after.access.historyHash='written';after.access.basisHash='new';return after;}
test('the short review retains every original and the exact query and has a separate path for already authorized sources',()=>{
 const batch=sourceBatch(args);
 assert.equal(batch.policies[0].operationId,'query.board');assert.deepEqual(batch.sources,[{obligationId:'word.1',disposition:'confirmed'}]);
 assert.equal(sourceBatch({...args,summary:authorized()}).policies.length,0);
 assert.equal(authorizationMatches(view,authorized()),true);
});
test('a saved choice, custom access or an unresolved item needs separate review',()=>{
 for(const extra of [{local:false},{working:{...working,revision:4}},{scope:()=>null},{get:()=> 'deferred'},{get:k=>k==='contract'?'review draft':undefined},{get:k=>k==='itemized'?true:undefined},{get:k=>k.endsWith(':reason')?'等下个版本':undefined}])assert.equal(sourceBatch({...args,...extra}),null);
 for(const update of [s=>s.access.ok=false,s=>s.access.entries[0].status='requires_replacement',s=>s.access.entries[0].basis.access='public',s=>s.sources[0].unresolved=true,s=>s.sources[0].referenceContext=true,s=>s.sources[0].referenceTable={},s=>s.sources[0].status='deferred',s=>s.sources[0].plans=[],s=>s.expectations.rows[0].reviewable=true,s=>s.access.entries[0].roleNames=[]]){
    const summary=structuredClone(view);update(summary);assert.equal(sourceBatch({...args,summary}),null,String(update));
 }
});
test('recording authorization may update the history but must not change anything the person reviewed',()=>{
 for(const update of [s=>s.access.entries[0].status='requires_confirmation',s=>s.sources[0].source='别的需求',s=>s.sources[0].plans[0].mappings[0].objectId='another',s=>s.access.entries[0].roleNames.push('同事'),s=>s.access.entries[0].visibility.value=false,s=>s.access.entries[0].basis.roleIds.push('other'),s=>s.expectations.rows[0].reviewable=true,s=>s.working.hash='v4',s=>s.capabilityIds.push('new'),s=>s.ok=false,s=>s.access.ok=false]){
   const other=authorized();update(other);assert.equal(authorizationMatches(view,other),false,String(update));
 }
});
test('continuing directly to a build needs a matching locally supported plan and saved contract',()=>{
 const env={working,selected:{sourceId:'local'},mapping:{kind:'supported'}};
 const options={environment:env,working,contract:{hash:'A'},captured:{hash:'A',ok:true}};
 assert.equal(localBuildReady(options),true);
 for(const extra of [{captured:{hash:'B',ok:true}},{working:{...working,revision:4}},{contract:null},{environment:{...env,update:{}}},{environment:{...env,selected:null}},{environment:{...env,mapping:{kind:'partial'}}},{environment:{...env,mapping:{kind:'supported',accounts:true}}},{environment:{...env,mapping:{kind:'supported',pending:['write']}}}])assert.equal(localBuildReady({...options,...extra}),false);
});

test('rechecking before generation cannot accept a different adopted plan',()=>{
 const selected={sourceId:'old',sourceHash:'before'},captured={ok:true,hash:'A'};
 const opts={working,contract:{hash:'A'},captured,expected:selected};
 const tryBuild=source=>localBuildReady({...opts,environment:{working,selected:source,mapping:{kind:'supported'}}});
 assert.ok(tryBuild(selected));assert.equal(tryBuild({...selected,sourceHash:'after'}),false);assert.equal(tryBuild({...selected,sourceId:'new'}),false);
});

test('the same explicitly adopted narrowing can explain both policies without combining their receipts',()=>{
 const summary=structuredClone(view),source=summary.sources[0].source='只有作者能删除自己的留言。';
 const root=summary.access.entries[0];
 root.status='requires_replacement';root.source=source;root.prior={id:'v2',access:'restricted'};
 root.removalChange={reason:source,parent:'留言'};
 const child=structuredClone(root);child.basis.operationId='query.reply';child.prior.id='prior-reply';child.name='回复';summary.access.entries.push(child);
 const batch=sourceBatch({...args,summary});
 assert.deepEqual(batch?.policies,[{operationId:'query.board',supersedes:'v2',decision:'replace-policy',reason:source},
  {operationId:'query.reply',supersedes:'prior-reply',decision:'replace-policy',reason:source}]);
 const after=structuredClone(summary);
 for(const entry of after.access.entries){entry.status='confirmed';delete entry.removalChange;entry.prior={id:'new'};}
 assert.ok(authorizationMatches(summary,after));
 after.access.entries[1].source='改要求';assert.equal(authorizationMatches(summary,after),false);
 for(const change of [e=>delete e.removalChange,e=>e.removalChange.reason='另一条',e=>e.prior.access='public',e=>delete e.prior.id,e=>e.basis.access='public',e=>e.projectionChange={added:['手机号']}]){
  const modified=structuredClone(summary);change(modified.access.entries[1]);assert.equal(sourceBatch({...args,summary:modified}),null,String(change));
 }
});
