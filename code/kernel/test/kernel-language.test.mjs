import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dirname } from 'node:path';
import { tempFile } from './database.mjs';
import { example } from './example.mjs';
import { createTranslator } from '../../agent-v1/ui/shared/i18n.js';
import { kernelTerms,localizedKernelLabels } from '../../agent-v1/server/core/kernel-language.mjs';
import { translateProjectLabels } from '../../agent-v1/server/requirements/space/hci/dsl-translations.mjs';

function fixture() {
  const contract=example();
  contract.roles.push('warehouseAdmin','regionalAdmin');
  contract.entities[0].fields.push({id:'stage',type:'enum',values:['privateValue','internalCode']});
  const labels={roles:{warehouseAdmin:'Warehouse administrator',regionalAdmin:'Regional administrator',viewer:'Operator'},
    commands:{change:'调整'},entities:{item:'明细'},fields:{'item.qty':'数量','item.active':'有效','item.stage':'阶段'},
    queries:{own:'个人明细'},inputs:{'change.id':'编号','change.delta':'增加量'},
    values:{'item.stage.internalCode':'Transit queue'},unused:{unknown:'Unrelated description'}};
  return {contract,labels};
}

test('the kernel translates only public display names and does not collapse distinct roles into the same generic name',async t=>{
  const spec=fixture(),initial=structuredClone(spec),dir=dirname(tempFile(t));
  const terms=kernelTerms(spec).map(t=>t.text),working={revision:1,hash:'version-one'};
  assert.deepEqual(terms.sort(),['Operator','Regional administrator','Transit queue','Warehouse administrator']);
  const before=localizedKernelLabels(spec,createTranslator(null,'zh-CN'));
  assert.equal(before.roles.viewer,'操作员');assert.equal(before.roles.regionalAdmin,'Regional administrator');
  let calls=0;
  const translations={'Regional administrator':'区域管理员','Transit queue':'运输队列'};
  const request={working,read:()=>({trial:{working},kernelTerms:terms}),modelClient:{async chat(messages){
    calls++;const items=JSON.parse(messages.at(-1).content);
    assert.deepEqual(items.map(item=>item.text).sort(),Object.keys(translations).sort());
    return {content:JSON.stringify({entries:items.map(({id,text})=>({id,translation:translations[text]}))})};
  }}};
  const {resource}=await translateProjectLabels(dir,request);
  const labels=localizedKernelLabels(spec,createTranslator(resource,'zh-CN'));
  assert.equal(labels.roles.regionalAdmin,'区域管理员');assert.equal(labels.roles.warehouseAdmin,'仓库管理员');
  assert.equal(labels.values['item.stage.internalCode'],'运输队列');assert.equal(labels.fields['item.qty'],'数量');
  assert.equal((await translateProjectLabels(dir,request)).calls,0);assert.equal(calls,1);
  assert.deepEqual(spec,initial);
});

test('unusable kernel labels cannot be billed as saved terms and mask the next retry',async t=>{
  const dir=dirname(tempFile(t)),working={revision:1,hash:'one'};
  let value;
  const request={working,read:()=>({trial:{working},kernelTerms:['Separate rooms']}),translateTerms:async()=>({
    content:JSON.stringify({entries:[{id:0,translation:value}]})})};
  for(value of ['房'.repeat(41),'分隔<房间>','分隔\n房间']){
    await assert.rejects(translateProjectLabels(dir,request),{code:'TRANSLATION_INVALID'});
  }
  value='独立房间';
  assert.equal((await translateProjectLabels(dir,request)).added,1);
  assert.equal((await translateProjectLabels(dir,request)).calls,0);
});
