import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createMeter} from './meter.mjs';
import {productReviewContext} from '../../../code/agent-v1/server/knowledge/decision-guidance.mjs';
import {generateCandidate} from '../../../code/kernel/gen/pipeline.mjs';
import {loadEnvFile,resolveModelConfig} from '../../../code/agent-v1/server/model.mjs';
const root=import.meta.dirname;
const [flag,run,selected,mode='scene']=process.argv.slice(2);if(flag!=='--live'||!/^[a-z0-9-]+$/.test(run)||!['scene','blind','old','hold'].includes(mode))throw Error('node scene.mjs --live run ids [scene|blind|old|hold]');
const config=resolveModelConfig(loadEnvFile(resolve(root,'../../../code/.env'),{...process.env}));if(config.model!=='deepseek-flash'||!config.apiKey)throw Error('DeepSeek Flash required');
const read=f=>readFileSync(join(root,f),'utf8').trim();const save=(file,data)=>writeFileSync(file,JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const ids=selected.split(',');const cases=JSON.parse(read(mode==='old'?'../2026-12-22-understanding-first/cases.json':mode==='hold'?'hold.json':'cases.json')).filter(c=>ids.includes(c.id)).sort((a,b)=>ids.indexOf(a.id)-ids.indexOf(b.id)).map(({id,text})=>({id,text}));
const dir=join(root,run);mkdirSync(dir);const draft=read('scene.txt'),review=read('scene-review.txt');save(join(dir,'batch.json'),{mode,cases,draft,review});
for(const {id,text} of cases){
 const dest=join(dir,id);mkdirSync(dest);const meter=createMeter(dest);const send=meter.forLevel(id);
 const ask=(stage,instruction,data,retry=0)=>{
  if(stage==='contract')throw Object.assign(Error('REACHED_AUTHOR'),{code:'REACHED_AUTHOR'});
  if(mode==='blind'&&stage==='productDraft')return 'unused';
  if(mode==='blind')delete data.draft;
  const prompt=stage==='productDraft'?draft:review+'\n若提供 failure 和 previousOutput，根据诊断修正格式，重新返回完整审查结果。保留原话约束。';
  save(join(dest,`input-${meter.summary().calls+1}.json`),{stage,data,prompt});return send(stage,prompt,data,retry);
 };
 let result;
 try{result=await generateCandidate({ask,designReview:true,reviewContext:productReviewContext,dir:dest,text});delete result.productDraft;}
 catch(e){result=e.code==='REACHED_AUTHOR'?JSON.parse(read(`${run}/${id}/intake.json`)):{error:e.code??e.name};}
 save(join(dest,'result.json'),result);save(join(dest,'cost.json'),meter.summary());console.log(id,result.decisions?.length,meter.summary().knownTokens,result.error??'');
}
