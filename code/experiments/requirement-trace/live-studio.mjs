// Isolated Studio with the normal V3 workflow. Use --start to submit the first
// synthetic request. --snapshot copies the frozen prototype for local trials.
// --replay-feedback repeats the rejected request in a separate, budgeted copy.
// Further decisions stay in Studio. No automatic acceptance.
import fs from 'node:fs';
import {postStudioTurn} from './studio-request.mjs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {startServer} from '../../agent-v1/server/index.mjs';
import {workingIdentity} from '../../agent-v1/server/requirements/space/hci/governance.mjs';
import {readSpaceRecord} from '../../agent-v1/server/requirements/space/space-store.mjs';
import {loadEnvFile,resolveModelConfig} from '../../agent-v1/server/model.mjs';
import {loadModelProviders,createModelRouter} from '../../agent-v1/server/model-providers.mjs';
import {orchestrationContextLimitsFromEnv} from '../../agent-v1/server/requirements/space/agents/workflow/v2/orchestration.mjs';
import {StageBudget} from '../tier0-oneagent-vs-dsh-2026-12-12/lib/budget.mjs';
import {createBudgetedModelClient} from '../tier0-oneagent-vs-dsh-2026-12-12/lib/model.mjs';

const root=path.resolve(import.meta.dirname,'../..');
const input=fs.readFileSync(path.join(import.meta.dirname,'forum-intake.json'));
const fixture=JSON.parse(input);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
if(hash(fs.readFileSync(path.join(import.meta.dirname,'forum-hide.expected.json'))) !== fixture.caseHash) throw Error('Frozen case changed');
const replay=process.argv.includes('--replay-feedback');
const snapshot=process.argv.includes('--snapshot');
if([snapshot,replay,process.argv.includes('--start')].filter(Boolean).length>1) throw Error('Choose just one experiment');
const dataRoot=fs.mkdtempSync(path.join(root,'data',replay?'studio-feedback-':snapshot?'studio-trial-':'studio-v3-forum-'));
let previous=null;
if(snapshot||replay) {
  const projectId='p_20261214_39d6e2';
  const source=path.join(root,'data','studio-v3-forum-z4WVQG','projects',projectId);
  const target=path.join(dataRoot,'projects',projectId);
  fs.cpSync(source,target,{recursive:true,errorOnExist:true,force:false});
  const bytes=fs.readFileSync(path.join(target,'dsl','requirement-space','conversation.json'));
  if(hash(bytes)!=='2a77344cbd0980580d7cbdbb9f8516e4e598d9b730827f3890f92b616c32b4ce') throw Error('Forum feedback snapshot changed');
  const [first,feedback]=JSON.parse(bytes).turns;
  const working=workingIdentity(readSpaceRecord(target).space);
  if(working.hash!==first.orchestrationInstallation.working.hash || feedback.status!=='clarification' || !feedback.text) throw Error('Invalid feedback basis');
  previous={projectId,working,text:feedback.text,requestId:feedback.requestId,conversationHash:hash(bytes)};
}
const env={...process.env};
loadEnvFile(path.join(root,'.env'),env);
Object.assign(env,{AISEP_GENERATION_EXECUTOR:'deepseek',AISEP_DSH_MAX_REPAIRS:'1',AISEP_DSH_EFFORT:'low',AISEP_DSH_TASK_TIMEOUT_MS:'600000'});
const router=createModelRouter(loadModelProviders(env),{...resolveModelConfig(env),maxRetries:0});
if(!router.configured) throw Error('Configure the Studio model first');
const events={record(type,entry={}) {
  const {call,model,reasoningEffort,elapsedMs,code,reason,usage,messagesHash,estimateTokens}=entry;
  const event={at:new Date().toISOString(),type,call,model,reasoningEffort,elapsedMs,code,reason,messagesHash,estimateTokens,
    input:usage?.prompt_tokens,output:usage?.completion_tokens,total:usage?.total_tokens,cached:usage?.prompt_cache_hit_tokens};
  fs.appendFileSync(path.join(dataRoot,'usage.jsonl'),JSON.stringify(event)+'\n');
  console.log(type,call??'',event.total??'',code??reason??'');
}};
const budget=new StageBudget({stage:replay?'studio-v3-feedback':'studio-v3-intake',...fixture.limits,events});
const modelClient=createBudgetedModelClient({router,budgetFor:()=>budget,events,requireEffort:null});
const app=await startServer({host:'127.0.0.1',port:Number(process.env.AISEP_STUDIO_PORT || 4321),env,loadEnv:false,dataRoot,
  engine:'v2',canonicalNarrative:true,narrativeGate:'advisory',enableTitleGeneration:false,enableClosedLoop:true,
  requirementsWorkflow:{mode:'workflow-v3',orchestrationLimits:orchestrationContextLimitsFromEnv(env)},modelClient});
const post=(route,body)=>postStudioTurn(app.baseUrl,route,body,fixture.limits.wallMs+30000);
const projectId=previous?.projectId??(await post('/api/projects',{title:'本地讨论区 · 需求到交付'})).project.id;
const manifest={projectId,baseUrl:app.baseUrl,createdAt:new Date().toISOString(),workflow:'workflow-v3',inputHash:hash(input),
  fixture,selection:router.defaultSelection,approval:'none',externalBuild:{maxRepairs:1,taskTimeoutMs:600000},
  ...(previous?{previous,stage:replay?'feedback-replay':'trial-only'}:{})};
fs.writeFileSync(path.join(dataRoot,'experiment.json'),JSON.stringify(manifest,null,2));
console.log(JSON.stringify({projectId,dataRoot,baseUrl:app.baseUrl}));
for (const signal of ['SIGINT','SIGTERM']) process.once(signal,async()=>{await app.close();});
if(process.argv.includes('--start')||replay) {
  try {
    const {turn}=await post(`/api/projects/${projectId}/requirement-space/conversation`,
      {requestId:replay?'forum.feedback.replay.1':'forum.intake.1',intent:'requirements',text:previous?.text??fixture.request,useTemplateDefaults:false});
    console.log('turn',turn.status,turn.result?.code??'');
  } catch(error) {console.error('experiment turn failed',error.code, error.message);}
}
