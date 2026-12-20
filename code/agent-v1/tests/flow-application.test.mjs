import test from 'node:test';
import assert from 'node:assert/strict';
import {compileFlow} from '../server/core/flow-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {buildCandidates} from '../server/requirements/space/materialize.mjs';
import {describeProcessApplication,processApplicationFiles} from '../server/harness/process-application.mjs';
import {editorStyles} from '../server/harness/process-editors.mjs';
const chat={title:'同伴交流',subject:'留言',summary:'同学发送消息。',layout:'thread',address:'person',roles:[{name:'同学',people:['试用样例甲','试用样例乙','试用样例丙','试用样例丁']}],submit:'发送',fields:[{label:'内容',kind:'longText'}],groups:{label:'讨论组',create:'建组',post:'发布'},pending:['语音通话']};
const workflow={title:'图纸',subject:'设计稿',summary:'制图员交图后审查员确认。',layout:'inbox',address:'person',roles:[{name:'制图员'},{name:'审查员'}],submit:'交图',fields:[{label:'图名',kind:'text'}],start:'待审',steps:[{by:'receiver',action:'通过',state:'完成'}]};
function build(p=chat){
 const {draft}=compileFlow(p.summary,p);const {space}=compileDraft(draft);
 const {model,queryModule}=buildCandidates(space).candidates.find(c=>c.valid);
 const operations=[...model.actions,...queryModule.queries].map(({id})=>({operationId:id,path:'/api/'+id,method:id.startsWith('query')?'GET':'POST'}));
 return {model,queryModule,operations,title:p.title};
}
test('desktop exchanges use the actual signed-in member and approved participant queries without the trial roster',()=>{
 const view=describeProcessApplication(build());assert.equal(view?.surface.kind,'flow');
 assert.equal(view.queries.length,3);assert.deepEqual(view.surface.pending,['语音通话']);
 const files=processApplicationFiles(view),src=files['public/app.js'];
 assert.match(src,/function createFlowView/);assert.match(src,/function groupForm/);assert.match(src,/function desktopContacts/);
 assert.doesNotMatch(src,/试用样例甲|trial\.actor|trial\.person|requirement-space/);assert.match(editorStyles('flow'),/\.tf-chat/);
 const missing=build();missing.queryModule.queries.pop();assert.equal(describeProcessApplication(missing),null);
 const visibility=build();delete visibility.queryModule.queries[0].visibility;assert.equal(describeProcessApplication(visibility),null);
});
test('ordered personal inbox and shared team queue retain distinct addressing rules',()=>{
 for(const address of ['person','team']){
  const view=describeProcessApplication(build({...workflow,address}));assert.equal(view?.surface.address,address);
  assert.equal(view.commands[0].fields.some(f=>f.id==='create.target'),address==='person');
  assert.equal(view.queries.length,1);
 }
});
test('delivery requires active recipient accounts in the selected role. Team requests do not invent a recipient',async()=>{
 const {validDelivery}=await import('../server/harness/flow-application.mjs');
 const enabled=new Map([['first',['role.owner']],['second',['role.owner']],['reviewer',['role.receiver']]]);
 const check=(op,args,role='role.owner')=>validDelivery(op,args,role,id=>enabled.get(id));
 assert.ok(check('create',{'create.target':'first'}));assert.ok(!check('create',{'create.target':'first'},'role.receiver'));
 assert.ok(check('create',{'create.target':'reviewer'},'role.receiver'));assert.ok(!check('create',{'create.target':'other'}));
 const group={'openGroup.member1':'first','openGroup.member2':'second','openGroup.member3':''};assert.ok(check('openGroup',group));
 enabled.delete('second');assert.equal(check('openGroup',group),false);assert.ok(check('post',{'post.group':'g'}));
});
