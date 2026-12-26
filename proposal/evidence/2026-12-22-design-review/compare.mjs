import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createMeter} from './meter.mjs';
import {loadEnvFile,resolveModelConfig} from '../../../code/agent-v1/server/model.mjs';
const here=import.meta.dirname,root=resolve(here,'../../..');
const get=f=>JSON.parse(readFileSync(f,'utf8'));
const save=(file,data)=>writeFileSync(file,JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const [flag,variant,name,ids,source]=process.argv.slice(2);
if(flag!=='--live'||!['A','B','C','D','direct'].includes(variant)||![name,source||'none'].every(s=>/^[a-z0-9-]+$/.test(s)))throw Error('node compare.mjs --live A|B|C|D|direct run [ids|all|old|hold|unseen] [draftRun]');
const config=resolveModelConfig(loadEnvFile(join(root,'code/.env'),{...process.env}));
if(config.model!=='deepseek-flash'||!config.apiKey)throw Error('Configured DeepSeek Flash required');
// The original A ran in the frozen workspace. A replay without that workspace uses
// the compatibility path with the archived intake prompts, and is labelled separately.
const frozen=variant==='A' && existsSync(join(root,'tmp/design-review/frozen/code/kernel/gen/pipeline.mjs'));
const from=path=>import(pathToFileURL(resolve(root,frozen?'tmp/design-review/frozen/code':'code',path)).href);
const cases=(ids==='old'?get(join(here,'../2026-12-22-understanding-first/cases.json')).filter(c=>['01','02','04','06'].includes(c.id)):get(join(here,ids==='hold'?'hold.json':ids==='unseen'?'unseen.json':'cases.json')).filter(c=>!ids||ids==='all'||ids==='hold'||ids==='unseen'||ids.split(',').includes(c.id))).map(({id,text})=>({id,text}));
const dir=join(here,name);mkdirSync(dir);
const baseline=variant==='A';
const {reviewReady,adviseQuestions,productReviewContext}=await from('agent-v1/server/knowledge/decision-guidance.mjs');
const {generateCandidate}=await from('kernel/gen/pipeline.mjs');
const {intakePrompt,intakeReviewPrompt}=get(join(here,'baseline/batch.json'));
const {productDraftPrompt,productReviewPrompt}=get(join(here,'draft/batch.json'));
const direct='请用用户的语言，为 text 里的需求设计一款简单、实用的软件，说明如何使用。若有确实需要用户决定的业务问题，请提出并给出建议。已明确的要求请直接沿用。只输出给用户看的内容，格式自由。';
save(join(dir,'batch.json'),{variant,cases,source,implementation:frozen?'frozen':'current-compatibility',...(baseline?{intakePrompt,intakeReviewPrompt}:variant==='direct'?{direct}:{productDraftPrompt,productReviewPrompt})});
for(const {id,text} of cases){
  const dest=join(dir,id);mkdirSync(dest);const meter=createMeter(dest),send=meter.forLevel(id);
  const ask=async(stage,instruction,data,retry,options)=>{
    if(stage==='contract')throw Object.assign(Error('REACHED_AUTHOR'),{code:'REACHED_AUTHOR'});
    save(join(dest,`input-${meter.summary().calls+1}.json`),{stage,data});
    if(baseline && stage==='intake' && !retry)instruction=intakePrompt;
    if(baseline && stage==='advice' && data.brief && !retry)instruction=intakeReviewPrompt;
    return send(stage,instruction,data,retry,{...options,effort:'high'});
  };
  let result={};
  try {
    if(baseline){
      try { result=await generateCandidate({ask,text,intake:true,designReview:false,reviewReady,dir:dest}); }
      catch(e){if(e.code!=='REACHED_AUTHOR')throw e;result=get(join(dest,'request.json'));}
    }else if(variant==='B'||variant==='direct') {
      result={draft:await ask(variant==='direct'?'direct':'productDraft',variant==='direct'?direct:productDraftPrompt,{text})};
    }else{
      const saved=get(join(here,source,'batch.json'));
      if(saved.cases.find(c=>c.id===id)?.text!==text)throw Error('Draft mismatch');
      const {draft}=get(join(here,source,id,'result.json'));if(!draft)throw Error('Missing draft');
      const context=variant==='D'?productReviewContext(text):{};
      result=JSON.parse(await ask('productReview',productReviewPrompt,{text,draft,...context}));
    }
    if(result.decisions?.length){const questions=result.decisions.map(({ text, reason, options }, i) => ({ id: `q${i}`, text, required: true,options: options.map((label, j) => ({ id: `o${j}`, label, text: label })),recommendation: { kind: 'ai', optionId: 'o0', reason } }));
      result.recommendations=(await adviseQuestions(questions,result.decisions,text,ask,result.brief)).map(q=>q.recommendation);
    }
  }catch(e){result={error:e.code??e.name};console.log(id,e.code??e.name);}
  save(join(dest,'result.json'),result);save(join(dest,'cost.json'),meter.summary());console.log(variant,id,result.decisions?.length??'-',meter.summary().knownTokens);
}
