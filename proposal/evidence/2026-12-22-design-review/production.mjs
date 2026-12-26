// The final comparison uses production code through the handoff to contract authoring.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createMeter} from '../../../code/kernel/gen/usage.mjs';
import {productReviewContext,adviseQuestions} from '../../../code/agent-v1/server/knowledge/decision-guidance.mjs';
import {generateCandidate} from '../../../code/kernel/gen/pipeline.mjs';
import {productDraftPrompt,productReviewPrompt} from '../../../code/kernel/gen/product-review.mjs';
import {loadEnvFile,resolveModelConfig} from '../../../code/agent-v1/server/model.mjs';
const root=import.meta.dirname;
const [flag,run,selected,source='hold']=process.argv.slice(2);if(flag!=='--live'||!/^[a-z0-9-]+$/.test(run)||!['scene','scene-old','hold','unseen','hold-final','unseen-final'].includes(source))throw Error('node production.mjs --live run ids [hold|unseen|scene|scene-old|hold-final|unseen-final]');
const config=resolveModelConfig(loadEnvFile(resolve(root,'../../../code/.env'),{...process.env}));if(config.model!=='deepseek-flash'||!config.apiKey)throw Error('DeepSeek Flash required');
const read=f=>readFileSync(join(root,f),'utf8');const save=(file,data)=>writeFileSync(file,JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const ids=selected.split(',');const set=['hold','unseen'].includes(source)?JSON.parse(read(source+'.json')):JSON.parse(read(source+'/batch.json')).cases;
const cases=set.filter(c=>ids.includes(c.id)).sort((a,b)=>ids.indexOf(a.id)-ids.indexOf(b.id)).map(({id,text})=>({id,text}));
if(cases.length!==ids.length)throw Error('Unknown case');
const dir=join(root,run);mkdirSync(dir);save(join(dir,'batch.json'),{source,cases,productDraftPrompt,productReviewPrompt});
for(const {id,text} of cases){
 const dest=join(dir,id);mkdirSync(dest);const meter=createMeter(dest);const send=meter.forLevel(id);
 const ask=(stage,instruction,data,retry=0)=>{
  if(stage==='contract')throw Object.assign(Error('REACHED_AUTHOR'),{code:'REACHED_AUTHOR'});
  if(!['hold','unseen'].includes(source)&&stage==='productDraft')return read(`${source}/${id}/product-draft.md`);
  save(join(dest,`input-${meter.summary().calls+1}.json`),{stage,data,instruction});return send(stage,instruction,data,retry,{autoEffort:true});
 };
 let result;
 try{result=await generateCandidate({ask,designReview:true,reviewContext:productReviewContext,dir:dest,text});delete result.productDraft;}
 catch(e){result=e.code==='REACHED_AUTHOR'?JSON.parse(read(`${run}/${id}/intake.json`)):{error:e.code??e.name};}
 if(result.decisions?.length){const questions=result.decisions.map(({ text, reason, options }, i) => ({ id:`q${i}`,text,required:true,options:options.map((label,j)=>({id:`o${j}`,label,text:label})),recommendation:{kind:'ai',optionId:'o0',reason}}));result.recommendations=(await adviseQuestions(questions,result.decisions,text,ask,result.brief)).map(q=>q.recommendation);}
 save(join(dest,'result.json'),result);save(join(dest,'cost.json'),meter.summary());console.log(id,result.decisions?.length,meter.summary().knownTokens,result.error??'');
}
