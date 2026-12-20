// Reproduce the failed unified intake check with a fixed model response and no network.
import {withUnifiedIntake} from '../../../code/agent-v1/server/core/unified-intake.mjs';
const text='编号唯一';
const record=(name,parent)=>({name,...(parent?{parent}:{}),fields:[{label:name+'名称',kind:'text',required:true}],read:['登记人','访客'],add:{label:'登记'+name,roles:['登记人']}});
const workspace={title:'采集记录',summary:'选择采集点查看标本',roles:['登记人','访客'],records:[record('采集点'),record('标本','采集点')]};
const workflow=withUnifiedIntake({modelClient:{chat:async()=>({content:JSON.stringify({workspace})})},prepareIntake:async packet=>({fallback:true,...packet})},{});
const response=await workflow.prepareIntake({text});
const draft=response.fallback||response.questions?.length?null:await workflow.draft({text,sourceBundle:{userMessages:[text]}});
console.log(JSON.stringify({input:text,source:'synthetic reply adapted from unified-intake.test.mjs',expected:'delegate with the original text when no business number is bound',
  wasDelegated:response.fallback===true,questions:response.questions?.length,domain:draft?.draft?.domain,
  actualInputs:draft?.draft?.actions?.filter(a=>a.id.includes('.add')).map(a=>a.inputFields.map(f=>f.name)),
  validationOk:draft?.validation?.ok,inputPreserved:(draft?.draft?.inputText??response.text)===text},null,2));
