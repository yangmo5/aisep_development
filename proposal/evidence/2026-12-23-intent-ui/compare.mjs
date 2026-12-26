// The same real provider and metering layer for each path. A conversation stops at the contract boundary.
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {resolve,join,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {createMeter} from '../../../code/kernel/gen/usage.mjs';
import {productDraftPrompt} from '../../../code/kernel/gen/product-review.mjs';
import {loadEnvFile,resolveModelConfig} from '../../../code/agent-v1/server/model.mjs';
const here=import.meta.dirname,repo=resolve(here,'../../..');
const get=f=>JSON.parse(readFileSync(f,'utf8')),digest=b=>createHash('sha256').update(b).digest('hex');
const write=(f,v)=>writeFileSync(f,JSON.stringify(v,null,2)+'\n',{flag:'wx'});
const productFiles=[
 'proposal/evidence/2026-12-23-intent-ui/compare.mjs',
 'code/kernel/gen/pipeline.mjs', 'code/kernel/gen/product-review.mjs', 'code/kernel/gen/usage.mjs',
 'code/kernel/parse-unique.mjs', 'code/agent-v1/server/model.mjs',
 'code/agent-v1/server/core/activity-constraints.mjs', 'code/agent-v1/server/core/question-group.mjs',
 'code/agent-v1/server/knowledge/decision-guidance.mjs', 'code/agent-v1/server/knowledge/operation-topics.mjs',
 'code/agent-v1/server/knowledge/practices.mjs', 'code/agent-v1/server/knowledge/product-review-retrieval.mjs',
 'code/agent-v1/server/requirements/space/activity.mjs', 'code/agent-v1/server/requirements/space/presentation-effects.mjs',
 'code/software_engineering_templates/practices/manifest.json',
];

function productSource(){
 const sha256=Object.fromEntries(productFiles.map(name=>[name,digest(readFileSync(join(repo,name)))]));
 return {digest:digest(JSON.stringify(sha256)),sha256};
}

const forbiddenProductionKeys=new Set(['domain','must','avoid','gold','grading','criterion','criteria','rubric','answerkey']);
function findForbiddenKey(value,path=[]){
 if(!value||typeof value!=='object')return;
 if(Array.isArray(value)){for(let i=0;i<value.length;i++){const found=findForbiddenKey(value[i],[...path,String(i)]);if(found)return found}return}
 for(const [key,child] of Object.entries(value)){
  if(forbiddenProductionKeys.has(key.toLowerCase()))return [...path,key].join('.');
  const found=findForbiddenKey(child,[...path,key]);if(found)return found;
 }
}

// The live path projects the frozen cases to id/text and only sends text and
// production artifacts. Guard structured inputs at the last request boundary.
export function assertProductionInput(input){
 const path=findForbiddenKey(input);
 if(path)throw Error(`Grading data in production input at ${path}`);
 return input;
}

export function reusableOriginal({level,input,sourceInput,usageRecord,rawExists,rawText}){
 if(!sourceInput||JSON.stringify(sourceInput)!==JSON.stringify(input))return;
 if(!usageRecord||usageRecord.event!=='call'||usageRecord.level!==level||
    usageRecord.stage!==input.stage||usageRecord.retry!==input.retry||usageRecord.error||
    !Number.isSafeInteger(usageRecord.tokens)||usageRecord.tokens<0||usageRecord.finish!=='stop'||
    typeof usageRecord.output!=='string'||!rawExists||typeof rawText!=='string'||!rawText.trim())return;
 return {raw:rawText,sourceCall:usageRecord.call,tokens:usageRecord.tokens,rawSha256:digest(rawText)};
}

function usageRecords(dir){
 const file=join(dir,'usage.jsonl');
 if(!existsSync(file))return [];
 return readFileSync(file,'utf8').split(/\r?\n/u).filter(Boolean).flatMap(line=>{
  try{return [JSON.parse(line)]}catch{return []}
 });
}

export function reusableFromC(source,level,input){
 for(const usage of usageRecords(source)){
  if(usage.event!=='call'||usage.stage!==input.stage||usage.retry!==input.retry||
     usage.mode!=='live'||usage.model!=='deepseek-flash'||usage.reasoningEffort!=='high'||usage.maxTokens!==32768||
     !Number.isSafeInteger(usage.call)||usage.call<1||typeof usage.output!=='string')continue;
  if(existsSync(join(source,`${input.stage}-failure-${input.retry+1}.json`)))continue;
  const sourceRoot=resolve(source),rawPath=resolve(source,usage.output);
  if(!rawPath.startsWith(join(sourceRoot,'raw')+sep))continue;
  try{
   const sourceInput=get(join(source,`input-${usage.call}.json`));
   const rawText=readFileSync(rawPath,'utf8');
   const replay=reusableOriginal({level,input,sourceInput,usageRecord:usage,rawExists:true,rawText});
   if(replay)return replay;
  }catch(error){if(error.code!=='ENOENT'&&!(error instanceof SyntaxError))throw error;}
 }
}

export async function runComparison([flag,group,subset,experiment='first',select='all']=process.argv.slice(2)){
 if(flag!=='--live'||!['A','B','C','D'].includes(group)||!['dev','hold'].includes(subset)||!/^[-a-z0-9]+$/.test(experiment))throw Error('compare.mjs --live A|B|C|D dev|hold name [01,02,..]');
 if(subset==='hold'&&!existsSync(join(here,'candidate.json')))throw Error('Freeze candidate before observing new cases');
 const lock=get(join(here,'freeze.json'));
 for(const name of [subset+'.json','baseline.json'])if(digest(readFileSync(join(here,name)))!==lock.sha256[name])throw Error('Study changed '+name);
 const cases=get(join(here,subset+'.json')).filter(x=>select==='all'||select.split(',').includes(x.id)).map(({id,text})=>({id,text}));
 if(!cases.length||select!=='all'&&cases.length!==select.split(',').length)throw Error('unknown ids');
 const sourceVersion=['C','D'].includes(group)?productSource():undefined;
 const config=resolveModelConfig(loadEnvFile(join(repo,'code/.env'),{...process.env}));if(config.model!=='deepseek-flash'||!config.apiKey)throw Error('Configured DeepSeek Flash required');
 const base=group==='B'?join(repo,'tmp/intent-ui/frozen'):repo;
 const from=name=>import(pathToFileURL(join(base,name)).href);
 const {generateCandidate}=await from('code/kernel/gen/pipeline.mjs');
 const {productReviewContext,adviseQuestions}=await from('code/agent-v1/server/knowledge/decision-guidance.mjs');
 const out=join(here,experiment,subset,group);mkdirSync(out,{recursive:true});
 const sourceFor=id=>join(here,experiment,subset,'C',id);
 const assertSource=()=>{
  if(sourceVersion&&sourceVersion.digest!==productSource().digest)throw Error('Product source changed during '+group+' '+subset+' '+experiment);
 };
 if(sourceVersion)console.log(new Date().toISOString(),group,'source',sourceVersion.digest,'cases',cases.map(c=>c.id).join(','));
 if(group==='D')for(const {id,text} of cases){
  if(existsSync(join(out,id,'result.json')))continue;
  const ref=join(sourceFor(id),'source.json');
  if(!existsSync(ref)||!isDeepStrictEqual(get(ref),sourceVersion))throw Error('Missing matching C source version for D '+id);
  if(!reusableFromC(sourceFor(id),id,{stage:'productDraft',instruction:productDraftPrompt,data:{text},retry:0})){
   throw Error('Missing identical successful C productDraft for D '+id);
  }
 }
 const direct='请像一名有经验的软件产品专家一样回复这位用户。理解对方的目标、主要业务与约束，指出仍需由对方决定的重要问题；可以直接开始时给出清楚的业务方案。用用户的语言自由回答，不写代码。';
 for(const {id,text} of cases){
  const dir=join(out,id);if(existsSync(join(dir,'result.json'))){console.log('already recorded',group,id);continue;}
  assertSource();
  mkdirSync(dir);if(sourceVersion)write(join(dir,'source.json'),sourceVersion);
  const m=createMeter(dir),send=m.forLevel(id);const shared=[];
  let num=0;
  console.log(new Date().toISOString(),group,id,'starting');
  const ask=async(stage,instruction,data,retry=0)=>{
   if(stage==='contract')throw Object.assign(Error('handoff'),{code:'HANDOFF'});
   assertSource();
   const input=assertProductionInput({stage,instruction,data,retry});
   write(join(dir,`input-${++num}.json`),input);
   if(group==='D'){
    const replay=reusableFromC(sourceFor(id),id,input);
    if(replay){
     const {raw,...reference}=replay;
     shared.push({group:'C',num,stage,retry,...reference});
     console.log(new Date().toISOString(),group,id,stage,retry,'reused C call',reference.sourceCall);
     return raw;
    }
    if(stage==='productDraft')throw Error('Missing identical analysis for D '+id);
   }
   console.log(new Date().toISOString(),group,id,stage,retry,'live');
   return send(stage,instruction,data,retry,{effort:'high'});
  };
  let r;
  try{
   if(group==='A')r={natural:await ask('productDraft',direct,{text})};
   else {
    const reviewContext=(...args)=>{
     const ctx=productReviewContext(...args);
     return group==='C'?{checks:ctx.checks,practices:[],trace:ctx.trace?.filter(entry=>!entry.version)}:ctx;
    };
    try{r=await generateCandidate({ask,text,dir,designReview:true,reviewContext});}
    catch(e){if(e.code!=='HANDOFF')throw e;r={...get(join(dir,'intake.json')),productDraft:readFileSync(join(dir,'product-draft.md'),'utf8')}}
    if(r.decisions?.length&&group!=='C'){
     const questions=r.decisions.map(({text,reason,options},i)=>({id:`q${i}`,text,required:true,options:options.map((s,j)=>({id:`o${j}`,label:s,text:s})),recommendation:{kind:'ai',optionId:'o0',reason}}));
     r.recommendations=(await adviseQuestions(questions,r.decisions,text,ask,r.brief)).map(q=>q.recommendation);
    }
   }
  }catch(e){if(!e.code)throw e;r={error:e.code,diagnostic:e.diagnostic}}
  assertSource();
  write(join(dir,'result.json'),{...r,shared,total:m.summary()});console.log(new Date().toISOString(),group,id,r.decisions?.length??'-',m.summary().knownTokens,r.error??'OK');if(m.summary().stopped)break;
 }
}

const mainPath=process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href;
if(mainPath===import.meta.url)await runComparison();
