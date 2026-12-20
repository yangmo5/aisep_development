import {test} from 'node:test';
import assert from 'node:assert/strict';
import {browserBusinessService} from '../server/harness/application-scaffold-seeder.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {buildCandidates} from '../server/requirements/space/materialize.mjs';
import {transferDraft} from '../server/core/transfer-draft.mjs';
// Run the generated service. No calls to the draft evaluator for actual results.
function generated(candidate){
 const bundle=browserBusinessService(candidate);
 return Function('bundle',bundle.source+'\nreturn runCommand;')({specification:bundle.specification});
}
const literal=value=>({op:'literal',value});
function expression(value,invocation={}){
 const action={id:'test',effects:[{fieldId:'observed',value}]};
 return generated({model:{actions:[action]}})('test',invocation);
}
test('sum handles empty or signed whole amounts, checking each intermediate result before continuing',()=>{
 const sum=items=>expression({op:'sum',collection:{op:'list',items:items.map(literal)}});
 assert.equal(sum([]).state.observed,0);assert.equal(sum([8,-2,5]).state.observed,11);
 for(const items of [[1,0.5],[Number.MAX_SAFE_INTEGER,1,-1],['5'],[null]])assert.equal(sum(items).status,'blocked');
});
test('presence, actor role, membership and composed labels retain the declared business meaning',()=>{
 const field={op:'field',id:'input.count'},call=(e,n=0)=>expression(e,{actorRoles:['role.desk'],input:{'input.count':n}}).state.observed;
 assert.equal(call({op:'required',arg:field}),true);assert.equal(call({op:'required',arg:field},null),false);
 assert.equal(call({op:'hasRole',roleId:'role.desk'}),true);assert.equal(call({op:'hasRole',roleId:'role.back'}),false);
 assert.equal(call({op:'in',arg:field,options:[literal(1),literal(3)]},3),true);
 assert.equal(call({op:'in',arg:field,options:[literal(1),literal(3)]},4),false);
 assert.equal(call({op:'text',parts:[literal('数量 '),field]},12),'数量 12');
 assert.equal(expression({op:'text',parts:[literal('x'.repeat(20001))]}).status,'blocked');
});
for(const inTransit of [false,true])test('generated service independently executes each stock scenario '+inTransit,()=>{
 const {draft}=transferDraft('分地点记录物料库存。',{kind:'transfer',title:'物料',keys:['物品','批号'],unit:'个',item:'材料',locations:['一部','二部'],inTransit});
 const {space}=compileDraft(draft);const run=generated(buildCandidates(space).candidates.find(c=>c.valid));
 for(const scenario of draft.scenarios){let world={};for(const s of scenario.steps){
   const result=run(s.actionId,{...s,world});assert.equal(result.status,s.expect.status,s.actionId+' '+result.reasonCodes.join());
   if(result.status==='denied')assert.deepEqual(result.state,world);world=result.state;
 }}
});
