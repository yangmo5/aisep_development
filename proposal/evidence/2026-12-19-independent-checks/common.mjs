import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,readdirSync,statSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {createModelClient,resolveModelConfig} from '../../../code/agent-v1/server/model.mjs';
import assert from 'node:assert/strict';
export const dir=import.meta.dirname,root=resolve(dir,'../../..'),temp=join(root,'tmp/independent-1219'),load=n=>JSON.parse(readFileSync(join(dir,n+'.json'),'utf8').replace(/^\uFEFF/,''));
export const save=(n,data,flag='wx')=>writeFileSync(join(dir,n+'.json'),JSON.stringify(data,null,2)+'\n',{flag});
export const hash=source=>createHash('sha256').update(source).digest('hex');
export const config=readStudioConfig({root:join(root,'code')}),modelConfig=resolveModelConfig(config.options.env);
export const model=modelConfig.model,reasoningEffort='high',limits={maxRequests:1,maxMillis:125000,knownTokenStop:80000,retries:0};
export const client=()=>{assert.equal(model,'deepseek-flash');return createModelClient(modelConfig,{maxRetries:0})};
export function snapshot(tag){
 const files={};function walk(k){const p=join(root,'code',k);if(statSync(p).isFile()){files[k]=hash(readFileSync(p));return;}for(const e of readdirSync(p,{withFileTypes:true})){if(e.name.startsWith('.')||e.name==='node_modules'||e.isSymbolicLink()||e.name==='__pycache__')continue;walk(k+'/'+e.name)}}
 for(const k of ['studio.mjs','studio-config.mjs','agent-v1/server','agent-v1/ui','agent-v1/prompts','agent-v1/tests','software_engineering_templates','project_knowledge'])walk(k);
 const {intake,workflow,narrativeGate,requirementsMaxCalls}=config.summary;const revision=hash(JSON.stringify(files));save(tag,{time:new Date().toISOString(),revision,model,reasoningEffort,config:{intake,workflow,narrativeGate,requirementsMaxCalls},limits,files});console.log('frozen',revision,Object.keys(files).length,intake,workflow,model);return revision;
}
