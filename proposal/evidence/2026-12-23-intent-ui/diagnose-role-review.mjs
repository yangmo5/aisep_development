import {appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {assertProductionInput, reusableFromC} from './compare.mjs';
import {generateCandidate} from '../../../code/kernel/gen/pipeline.mjs';
import {productDraftPrompt, productReviewPrompt} from '../../../code/kernel/gen/product-review.mjs';
import {createMeter} from '../../../code/kernel/gen/usage.mjs';
import {loadEnvFile, resolveModelConfig} from '../../../code/agent-v1/server/model.mjs';
import {adviseQuestions} from '../../../code/agent-v1/server/knowledge/decision-guidance.mjs';

const previousPrompt=JSON.parse(readFileSync(join(import.meta.dirname,'diagnosis/decision-first/01/input-2.json'),'utf8')).instruction;
const [previousMain,...sections]=previousPrompt.split('\n\n');
const paragraphs=previousMain.split('\n');
if(paragraphs.length!==3 || !paragraphs[1].startsWith('假如现在要给两个人试用'))throw Error('PREVIOUS_PROMPT_DRIFT');
paragraphs[1]='把原话里的各方当作现实业务的参与者。对于每个必要动作，哪些人能在软件里办理，谁只能查看？若用户只说一个组织、场所或业务流程，没说谁来执行，先问清各项操作的分工。自助办理、由专人统一办理、按职责交接，若都讲得通就合在一个自然的问题里。用真实业务称呼和实际后果，不要编造岗位、人数、范围或以试用方便作为推荐理由。当前登录者能被自动记录，仍不能据此认定谁有资格操作。个人使用、本人明确操作或原话已明确分工时不问。涉及保密时分清内容和身份的可见范围。依赖先有数据时要知道谁来提供。';
const main=paragraphs.join('\n')+'勾选任何一个答案时都不应迫使别题改答案。能合并的合并。';
const protocol=sections.join('\n\n');
const prompt = main + '\n\n' + protocol;
const here=import.meta.dirname, repo=resolve(here,'../../..'), group='role-review';
const ids=['01','05','10','16'], root=join(here,'diagnosis',group), logFile=join(repo,'tmp/intent-ui/diagnose-role-review.log');
const read=p=>readFileSync(p,'utf8'), get=p=>JSON.parse(read(p));
const write=(p,v)=>writeFileSync(p,JSON.stringify(v,null,2)+'\n',{flag:'wx'});
const sha=b=>createHash('sha256').update(b).digest('hex');
const key=({instruction,data})=>sha(JSON.stringify([instruction,JSON.stringify(data)]));
const guard=(ok,code)=>{if(!ok)throw Object.assign(Error(code),{code})};
const log=(...args)=>{const s=[new Date().toISOString(),group,...args].join(' ');appendFileSync(logFile,s+'\n');console.log(s)};
const usage=dir=>read(join(dir,'usage.jsonl')).split(/\r?\n/u).filter(Boolean).map(JSON.parse).filter(r=>r.event==='call');
const seen=new Set(), original=get(join(here,'diagnosis/source.json'));
const mode=process.argv[2];
guard(process.argv.length===3 && ['--check','--live'].includes(mode),'Use --check or --live');
for(const [name,expected] of Object.entries(original.source.sha256)){
  guard((name.startsWith('code/')||name.endsWith('/compare.mjs'))&&!name.includes('..')&&sha(readFileSync(join(repo,name)))===expected,'SOURCE_CHANGED_'+name);
}
for(const id of ids)for(const path of ['first/dev/C','first/dev/D','diagnosis/no-draft','diagnosis/new-draft','diagnosis/decision-first']){
  const dir=join(here,path,id);
  for(let i=1;existsSync(join(dir,`input-${i}.json`));i++)seen.add(key(get(join(dir,`input-${i}.json`))));
}
const refs=ids.map(id=>{
  const src=join(here,'diagnosis/new-draft',id), initial=get(join(src,'input-1.json')), old=get(join(src,'input-2.json'));
  const {text,draft,practices,checks}=old.data, previous=get(join(src,'result.json'));
  const replay=reusableFromC(src,id,initial), first=usage(src).find(r=>r.call===replay?.sourceCall);
  guard(!previous.error && previous.total.complete && replay && first && first.stage==='productDraft' && first.retry===0 &&
    replay.raw===draft && read(join(src,'product-draft.md'))===draft && sha(initial.instruction)===original.newDraftPrompt &&
    isDeepStrictEqual(initial.data,{text}) && old.stage==='productReview' && old.instruction===productReviewPrompt && old.retry===0,'REFERENCE_MISMATCH');
  const prior=get(join(here,'diagnosis/decision-first',id,'input-2.json'));
  guard(prior.instruction===previousPrompt && JSON.stringify(prior)===JSON.stringify({...old,instruction:previousPrompt}),'DECISION_INPUT_DRIFT');
  const input=assertProductionInput({...old,instruction:prompt});
  guard(!seen.has(key(input)),'DUPLICATE_INPUT');
  return {id,text,initial,old,first,replay,context:{practices,checks,trace:previous.knowledge}};
});
function metrics(rows){
  const sum=k=>rows.reduce((n,r)=>n+(r[k]??0),0),unknown=rows.filter(r=>!Number.isSafeInteger(r.tokens)).length;
  return {calls:rows.length,retries:sum('retry'),ms:sum('ms'),knownTokens:sum('tokens'),unknown,tokens:unknown?null:sum('tokens')};
}
async function run({id,text,initial,old,first,replay,context}){
  const dir=join(root,id), start=performance.now();mkdirSync(dir);
  const meter=createMeter(dir),send=meter.forLevel(id),shared=[],history=[];
  const ask=async(stage,instruction,data,retry=0)=>{
    if(stage==='contract')throw Object.assign(Error('HANDOFF'),{code:'HANDOFF'});
    const num=history.length+1;
    if(stage==='productDraft'){
      guard(num===1&&retry===0&&instruction===productDraftPrompt&&isDeepStrictEqual(data,initial.data),'DRAFT_DRIFT');
      write(join(dir,'input-1.json'),initial);
      const {raw,...reference}=replay;
      history.push({num,stage,retry,sha256:key(initial),source:`diagnosis/new-draft/${id}/${first.output}`});
      shared.push({group:'new-draft',num,stage,retry,...reference,ms:first.ms});
      log(id,stage,'reused new-draft',first.tokens,'tokens');return raw;
    }
    guard(stage==='productReview' && (num===2&&retry===0&&instruction===productReviewPrompt ||
      num===3&&retry===1&&instruction.startsWith(productReviewPrompt+'\n')&&data.failure&&typeof data.previousOutput==='string'),'UNEXPECTED_REQUEST');
    const {previousOutput,failure,...base}=data;
    guard(JSON.stringify(base)===JSON.stringify(old.data),'REVIEW_DATA_DRIFT');
    // Keep only the pipeline's own one-time repair suffix if the initial review fails validation.
    const input=assertProductionInput({stage,instruction:prompt+instruction.slice(productReviewPrompt.length),data,retry});
    const sha256=key(input),call=meter.summary().calls+1;
    write(join(dir,`input-${num}.json`),input);
    guard(!seen.has(sha256),'DUPLICATE_BLOCKED');seen.add(sha256);
    history.push({num,stage,retry,sha256,call});log(id,stage,'live',call,'retry',retry);
    try{return await send(stage,input.instruction,input.data,retry,{effort:'high'})}
    finally{const r=usage(dir).find(r=>r.call===call);log(id,stage,call,r?.finish??'-',r?.error??'-',r?.tokens??'unknown','tokens',r?.ms??'-','ms')}
  };
  let result,stop='questions';
  try{
    try{result=await generateCandidate({ask,text,dir,designReview:true,reviewContext:()=>context})}
    catch(e){
      if(e.code!=='HANDOFF')throw e;
      stop='before-contract';result={...get(join(dir,'intake.json')),productDraft:read(join(dir,'product-draft.md'))};
    }
    if(result.decisions.length){
      const questions=result.decisions.map(({text,reason,options},i)=>({id:`q${i}`,text,required:true,
        options:options.map((s,j)=>({id:`o${j}`,label:s,text:s})),recommendation:{kind:'ai',optionId:'o0',reason}}));
      result.recommendations=(await adviseQuestions(questions,result.decisions,text,ask,result.brief)).map(q=>q.recommendation);
    }
  }catch(e){
    stop='failed';result={error:e.code??e.name,diagnostic:e.diagnostic,failure:e.failure,failedStage:e.failedStage,attempts:e.attempts};
    write(join(dir,'error.json'),result);
  }
  const rows=usage(dir),actual=metrics(rows),logical=metrics([first,...rows]),wallMs=Math.round(performance.now()-start);
  const summary={group,id,stop,questions:result.decisions?.length??null,error:result.error,actual,logical,wallMs};
  write(join(dir,'result.json'),{...result,...summary,history,shared,total:meter.summary()});
  log(id,stop,result.error??'OK',JSON.stringify(summary));return {summary,rows,first};
}
if(mode==='--check')console.log('Verified all four new-draft sources and unique review prompts',ids,sha(main),sha(prompt));
else{
  const config=resolveModelConfig(loadEnvFile(join(repo,'code/.env'),{...process.env}));
  guard(config.model==='deepseek-flash'&&config.apiKey,'STUDIO_FLASH_REQUIRED');
  mkdirSync(root);
  const start=performance.now();
  write(join(root,'source.json'),{ids,group,model:config.model,effort:'high',source:original.source,script:sha(readFileSync(import.meta.filename)),
    from:'diagnosis/new-draft',previousPrompt:sha(previousPrompt),main:sha(main),protocol:sha(protocol),prompt:sha(prompt),startedAt:new Date().toISOString()});
  log('starting',ids.join(','),sha(prompt));
  const completed=[];
  for(let i=0;i<refs.length;i+=2)completed.push(...await Promise.all(refs.slice(i,i+2).map(run)));
  const summary={cases:completed.map(r=>r.summary),actual:metrics(completed.flatMap(r=>r.rows)),logical:metrics(completed.flatMap(r=>[r.first,...r.rows])),
    wallMs:Math.round(performance.now()-start),endedAt:new Date().toISOString()};
  write(join(root,'summary.json'),summary);log('finished',JSON.stringify(summary.actual),JSON.stringify(summary.logical),summary.wallMs,'ms');
  if(summary.cases.some(c=>c.error))process.exitCode=1;
}
