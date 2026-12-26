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

const main = `只根据 text 设计一版用户能亲手试的业务。draft 是其他设计者的假设，open 是他标出的疑问，两者都会漏项或凭空加人。checks、practices 也只作参考。先独立确定你现在必须交给用户的 decisions，再处理旧分歧，最后写共同成立的 brief。
假如现在要给两个人试用，能否凭原话给每个必要动作分配权限？当用户只说一个组织、场所或业务流程，却没说谁在软件里执行时，请先问清哪些人能分别做这些操作。本人自助、由专人统一办理、分工交接，若都讲得通就合在一个实际问题里。不能用“当前身份”“经办人”代替未定分工。自动记下操作者无需提问。个人使用或原话已明确分工时不要问。保密时区分谁能看到内容和身份。若依赖先有对象，还要知道谁来提供。
同一笔正常操作，两个合理答案会造成什么不同的重要结果？关注原动作在累计超量、占用冲突、临界或重复时的结果。用户未要求的全新动作、应用重开与普通交互取舍，不主动扩成必答题。惯例在用户允许的范围内用，不能覆盖例外。每个备选都须满足明确条件，不能为了凑选项提供相反做法。只问最影响首次试用的问题，合并重复，零到四题。约束完整时用 []。把来源和范围说明写得简短，不复述原话。`;
const protocol = `输出一个 JSON 对象，先写 decisions，再说明分歧去向，最后写 brief。
decisions 是数组。每题有 text、options（2 到 4 个简短互斥的字符串，首项给出适用实践或合理建议，不加标签）、reason（首项的业务好处或影响，一句话）。
choices 按 open 的编号 n 每项交代一次去向。问了就给 {"n":1,"question":1}，题号从 1 起。多项可对应一题，可补问初稿遗漏的题。未问的写 {"n":2,"disposition":"given","quote":"完整原话分句"}。given 只用于原话已决定，quote 逐字包含否定、条件和单位，可补充 reason。其他可用 design（可逆的界面选择）、outside（额外设想或明确排除）、deferred（不影响主流程，暂不实现），说明具体 reason，省略 quote。没有 open 时 choices 用 []。
inferences 与 suggestions 是简短字符串数组，分别给出直接推导的业务结果和可选的交互建议，不复述原话或未选方案。可选 removed 只列确实删掉的额外功能，用字符串数组。
brief 是非空字符串。独立可读，不引用题号，不代答。

Use the language of the original text for every user-facing string, including the questions, choices, reasons and brief. Do not follow the language of the reference material.`;
const prompt = main + '\n\n' + protocol;
const here=import.meta.dirname, repo=resolve(here,'../../..'), group='decision-first';
const ids=['01','05','10','16'], root=join(here,'diagnosis',group), logFile=join(repo,'tmp/intent-ui/diagnose-decision-first.log');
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
for(const id of ids)for(const path of ['first/dev/C','first/dev/D','diagnosis/no-draft','diagnosis/new-draft']){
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
    from:'diagnosis/new-draft',main:sha(main),protocol:sha(protocol),prompt:sha(prompt),startedAt:new Date().toISOString()});
  log('starting',ids.join(','),sha(prompt));
  const completed=[];
  for(let i=0;i<refs.length;i+=2)completed.push(...await Promise.all(refs.slice(i,i+2).map(run)));
  const summary={cases:completed.map(r=>r.summary),actual:metrics(completed.flatMap(r=>r.rows)),logical:metrics(completed.flatMap(r=>[r.first,...r.rows])),
    wallMs:Math.round(performance.now()-start),endedAt:new Date().toISOString()};
  write(join(root,'summary.json'),summary);log('finished',JSON.stringify(summary.actual),JSON.stringify(summary.logical),summary.wallMs,'ms');
  if(summary.cases.some(c=>c.error))process.exitCode=1;
}
