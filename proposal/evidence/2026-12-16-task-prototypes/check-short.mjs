import {load,archive} from './fixtures.mjs';
const {registerDraft}=await load('agent-v1/server/core/register-draft.mjs'),{validateDraft}=await load('agent-v1/server/requirements/space/drafting/draft-schema.mjs'),{compileDraft}=await load('agent-v1/server/requirements/space/drafting/draft-compiler.mjs'),{validateCompiledSpace}=await load('agent-v1/server/requirements/space/drafting/draft-gate.mjs');
const first=archive('targeted-volume'),choices=archive('targeted-responses').volume;
const role='个人',f=(key,label)=>({key,label,type:'decimal',digits:2,min:0.01});
const tool={kind:'register',title:'用量记录',roles:[role],create:[role],edit:[role],move:[],layout:'list',stages:['在用','已完成'],item:'记录',fields:[f('len','长'),f('width','宽'),f('depth','高'),{key:'day',label:'上次日期',type:'date',pastOnly:true}],calculation:{label:'用量',formula:'len * width * depth / 1000',digits:2,unit:'升'},elapsed:{date:'day',comparison:'gte',days:7,label:'已到期',action:'已更新'}};
for(const t of [choices,choices.map(v=>v==='升'?'升数':v),['升']]){
 try { const text=[first.text,...t].join('\n'),{draft}=registerDraft(text,structuredClone(tool)),c=validateDraft(draft,{inputText:text});console.log(c.valid,c.diagnostics.slice(0,3));if(!c.valid)continue;const {space}=compileDraft(draft);const g=validateCompiledSpace(space,{trajectoryId:space.trajectories[0].id});console.log(g.ok,g.diagnostics.slice(0,4)); }catch(e){console.log(e.message, e.diagnostics?.slice(0,3),e.stack.split('\n').slice(1,4))}
}
