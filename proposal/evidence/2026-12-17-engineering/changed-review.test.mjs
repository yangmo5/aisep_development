import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
import {readSpaceSnapshot} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {compileDirectReleaseContract} from '../../../code/agent-v1/server/requirements/space/hci/direct-release-compiler.mjs';
const source=path.resolve(import.meta.dirname,'../../../code/data/studio-engineering-1217b/projects/p_20261216_9c0f43');
for(const custom of ['','补充要求，护士须在交班前核对当天应收。'])test(`staged release updates changed operation, keeps reviewed notes ${custom}`,t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-upgrade-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const s=readSpaceSnapshot(source,6).space;const before=structuredClone(s.base.model.acceptance);
 const id='acceptance.direct.action.order.confirm';s.base.model.acceptance.find(e=>e.id===id).text+=custom;
 const sub='dsl/requirement-space',rel=sub+'/requirements-release/suggestions';fs.cpSync(path.join(source,rel),path.join(root,rel),{recursive:true});fs.writeFileSync(path.join(root,sub,'space.json'),JSON.stringify(s));
 const actual=compileDirectReleaseContract(root).suggestion.acceptance;const item=actual.find(e=>e.id===id);
 assert.match(item.text,/25 元/);assert.match(item.text,/4 小时/);assert.match(item.text,/开封时间/);assert.doesNotMatch(item.text,/20 元/);assert.ok(item.text.includes(custom));
 assert.ok(item.sourceRefs.some(v=>v.startsWith('source.evolution.')));assert.deepEqual(actual.filter(a=>a.id!==id),before.filter(a=>a.id!==id));
});
