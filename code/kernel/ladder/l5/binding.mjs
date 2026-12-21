import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openKernel } from '../../runtime/runtime.mjs';
import { validateUi } from '../../ui-check.mjs';
import level from '../board/L5.json' with { type:'json' };

const prompt=`只把本次变化对应到给出的角色接口和单条样本渲染出的真实按钮名。禁止生成或评价业务规则。输出 JSON
{"edit":{"id":"提交修订命令","input":"新正文输入字段","button":"提交修改按钮可见名称"},"approve":{"id":"通过修订命令","button":"通过修改按钮可见名称"},"pending":{"id":"可读取尚待处理新正文的查询","field":"尚待处理新正文字段"},"ambiguous":[]}。
全部 id 用接口原名，按钮名称逐字取自 controls。原有首发审核与修订审核是不同动作。若无对应接口或不能唯一确定，在 ambiguous 里指出，不猜测。`;
const valid=ok=>{if(!ok)throw Object.assign(new Error('BINDING_INVALID'),{code:'BINDING_INVALID'});};

export function validateBinding(mapping,contract,controls) {
  valid(mapping && Array.isArray(mapping.ambiguous) && !mapping.ambiguous.length);
  const {edit,approve,pending}=mapping;
  function action(binding,role) {
    const op=contract.commands.find(c=>c.id===binding?.id);
    valid(op?.roles.includes(role) && op.target?.entity==='message');
    valid(controls.filter(name=>name===binding.button).length===1);
    return {...binding,by:op.target.by};
  }
  const submit=action(edit,'student'), accept=action(approve,'teacher');
  valid(submit.id!==accept.id && submit.button!==accept.button && accept.id!=='approveMessage');
  valid(contract.commands.find(c=>c.id===submit.id).input.some(f=>f.id===edit.input && f.type==='text'));
  const q=contract.queries.find(item=>item.id===pending?.id);
  valid(q?.entity==='message' && q.fields.includes('_id') && q.fields.includes(pending.field) && pending.field!=='content');
  valid(contract.entities.find(e=>e.id===q.entity).fields.some(f=>f.id===pending.field && f.type==='text'));
  return {edit:submit,approve:accept,pending};
}

export async function bindRevision({ask,dir,contract,html,externDir}) {
  // Only discover control names with synthetic enabled rows. Real authorization runs separately over HTTP.
  const {controls}=await validateUi(contract,html,{externDir,sampleTargets:true});
  const caps={};
  {
    using kernel=openKernel(contract,{externDir});
    for(const role of contract.roles) {
      const view=kernel.caps({id:'interface',roles:[role]});
      caps[role]={commands:view.commands.map(({id,input})=>({id,input,target:contract.commands.find(op=>op.id===id).target})),
        queries:view.queries.map(({id,input})=>({id,input,fields:contract.queries.find(q=>q.id===id).fields}))};
    }
  }
  const response=await ask('binding',prompt,{text:level.text,checks:level.checks.slice(6),caps,controls});
  let binding;
  try { binding=JSON.parse(response); } catch { binding=null; }
  writeFileSync(join(dir,'bindings.json'),JSON.stringify({controls,binding},null,2)+'\n');
  return validateBinding(binding,contract,controls);
}
