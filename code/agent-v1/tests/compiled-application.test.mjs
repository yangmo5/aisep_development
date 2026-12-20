import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DEVELOPMENT_PROMPT} from '../ui/shared/development-request.js';
import {canUseCompiledApplication} from '../server/harness/deepseek-executor.mjs';

const inputHash='3'.repeat(64),prompt=DEVELOPMENT_PROMPT+'\nDevelopment input: '+inputHash;
const task={attempt:1,scaffoldSeeded:true,processApplicationPrefilled:true,sourcePins:{inputHash},applicationProfileHash:'7'.repeat(64)};
test('only an exact Studio generation request with a complete prepared app may skip external coding',()=>{
 assert.equal(canUseCompiledApplication({task,prompt}),true);
 for(const override of [{prompt:'Please also add export'}, {prompt:prompt+'\nMore work'}, {images:[{}]}, {imageEvidence:'new notes'}, {continuation:{}},
   ...[{attempt:2},{scaffoldSeeded:false},{processApplicationPrefilled:false},{taskAuthoringHash:'x'},{sourcePins:{inputHash:'9'.repeat(64)}},{applicationProfileHash:null}].map(mod=>({task:{...task,...mod}}))]){
   assert.equal(canUseCompiledApplication({task,prompt,...override}),false,JSON.stringify(override));
 }
});
import {canCompileAdoptedApplication} from '../server/harness/task-package.mjs';
import {taskFixture,collection} from './effect-handoff-fixture.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';
import fs from 'node:fs';import path from 'node:path';

test('default engine retains authored edits and sends unsupported tasks to the normal implementation path',t=>{
 const dir=createTempDir('aisep-generator-');t.after(()=>removeTempDir(dir));const workspace={dir:()=>dir};
 const {specification,developmentInput}=taskFixture(collection().spec);
 const source={record:{input:developmentInput},source:{package:{specification}}};
 const store={projectDir:()=>dir,listRuns:()=>[]};
 const options={store,workspace,source,projectId:'sample'};
 assert.equal(canCompileAdoptedApplication(options),true);
 assert.deepEqual(fs.readdirSync(dir),[]);
 fs.mkdirSync(path.join(dir,'application','public'),{recursive:true});fs.writeFileSync(path.join(dir,'application/public/app.js'),'// my own edits');
 assert.equal(canCompileAdoptedApplication(options),false);
 assert.equal(canCompileAdoptedApplication({...options,source:{record:{input:{}}}}),false);
});
