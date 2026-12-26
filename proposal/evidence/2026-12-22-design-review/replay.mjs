// Replay archived replies through the production code. Does not need credentials or the Studio database.
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync, realpathSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { generateCandidate } from '../../../code/kernel/gen/pipeline.mjs';
import { productReviewContext } from '../../../code/agent-v1/server/knowledge/decision-guidance.mjs';
import { verifyExpectations } from '../../../code/kernel/gen/expectation.mjs';
import { displayLabels } from '../../../code/kernel/gen/labels.mjs';
import { productDraftPrompt, productReviewPrompt } from '../../../code/kernel/gen/product-review.mjs';
const base=import.meta.dirname;
const read=path=>readFileSync(join(base,path),'utf8');
const get=path=>JSON.parse(read(path));
const out={mode:'offline',providerCalls:0,intake:[],studio:[]};
const tmp=mkdtempSync(join(tmpdir(),'aisep-review-replay-'));
try {
  for(const [run,source] of [['necessary','scene'],['scoring-final','scene'],['old-final','scene-old'],['hold-final','hold-final'],['unseen-final','unseen-final'],['calibration','unseen-final'],['recheck','hold-final'],['guard-check','scene-old']]) {
    for(const {id,text} of get(run+'/batch.json').cases){
      const dir=join(tmp,run+'-'+id); mkdirSync(dir);
      const draft=read(`${source}/${id}/product-draft.md`);
      const record=`${run}/${id}`;
      const fresh=source===run;
      const reviewIndex=fresh?2:1;
      const batch=get(run+'/batch.json');
      const archivedPrompt=batch.prompt??batch.productReviewPrompt;
      const input=get(record+`/input-${reviewIndex}.json`).data;
      const log={run,id,promptIdenticalToCurrent:archivedPrompt===productReviewPrompt};const stages=[];
      const ask=async(stage,prompt,data)=>{
        if(stage==='contract')throw Object.assign(new Error('handoff'),{handoff:true});
        stages.push(stage);
        if(stage==='productDraft'){
          assert.equal(prompt,productDraftPrompt);assert.deepEqual(data,{text});return draft;
        }
        assert.equal(stage,'productReview');assert.equal(prompt,productReviewPrompt);
        if(['calibration','recheck','guard-check'].includes(run))assert.equal(prompt,archivedPrompt);
        assert.equal(data.text,text);assert.equal(data.draft,draft);
        log.reviewContextIdentical=JSON.stringify(input)===JSON.stringify(data);
        if(fresh||log.promptIdenticalToCurrent)assert.deepEqual(data,input);
        return read(`${record}/raw/0${reviewIndex}.txt`);
      };
      let result;
      try{result=await generateCandidate({ask,designReview:true,reviewContext:productReviewContext,dir,text});}
      catch(e){if(!e.handoff)throw e;result=JSON.parse(readFileSync(join(dir,'intake.json'),'utf8'));}
      assert.deepEqual(stages,['productDraft','productReview']);
      const expected=get(record+'/result.json');assert.equal(result.brief,expected.brief);
      assert.deepEqual(result.decisions.map(q=>q.text),expected.decisions.map(q=>q.text));
      assert.ok(result.decisions.every(q=>q.source===text));
      out.intake.push({...log,questions:result.decisions.length});
    }
  }
  for(const [name,part] of [['score','answer'],['food','answer'],['nine','opening'],['board','answer']]) {
    const path=`studio-${name}/${part}`;
    const contract=get(path+'/contract.json');const input=get(path+'/expectation-input.json');
    const req=get(path+'/request.json');const brief=req.brief;
    assert.ok(!JSON.stringify(input).includes(brief));
    const sources=new Set([req.text,...(req.replies??[]),req.answer]);
    assert.ok(contract.sources.every(s=>sources.has(s.text)));
    assert.ok(input.sources.every(s=>sources.has(s.text)||req.decisions?.some(q=>q.text===s.text)));
    assert.equal(get(path+'/comparison.json').aligned,true);assert.ok(get(`studio-${name}/browser.json`).passed);
    const rows=read(path+'/usage.jsonl').trim().split('\n').map(JSON.parse);
    const orig=get(path+'/'+rows.find(s=>s.stage==='contract').output);
    const labels=displayLabels(contract,orig.labels);
    const stats={name,ruleSources:contract.sources.length,scenarios:get(path+'/comparison.json').passedIds.length};
    if(name==='board'){
      const browser=get('studio-board/browser.json');
      const aliases=get('studio-board/names.json');
      assert.ok(aliases.passed);assert.equal(aliases.conversationPosts,0);
      const baseRows=browser.steps.at(-1).records.map(({id,text})=>({id,text}));
      for(const step of aliases.steps){
        assert.deepEqual(step.records.map(({id,text})=>({id,text})),baseRows);
        assert.equal(step.records.filter(row=>row.canDelete).length,1);
        assert.ok(step.actor.includes(step.records.find(row=>row.canDelete).author));
      }
      stats.namesVerified=aliases.steps.length;
    }
    if(name==='food'){
      assert.deepEqual(labels.roles,{volunteer:'志愿者',resident:'居民'});stats.parsedRoles=labels.roles;
      assert.equal(get(`studio-${name}/translation-test.json`).ok,true);
    }
    if(name==='nine'){
      const first=get(path+'/contract-before-alignment.json');
      const reply=read(path+'/'+rows.find(r=>r.stage==='expectation').output);
      const ask=async(stage,prompt,data,retry)=>{assert.equal(stage,'expectation');assert.equal(retry,0);return reply;};
      for(const [key,c] of [['original',first],['revised',contract]]){
        const dir=join(tmp,key);mkdirSync(dir);
        const result=await verifyExpectations({ask,dir,candidate:{contract:c},sources:input.sources,revise:async()=>({error:'offline'})});
        const v=result.verification;
        stats[key]={scenarios:v.scenarios.length,passed:v.passedIds.length,disagreements:v.disagreements.length,details:v.disagreements,steps:v.scenarios.reduce((n,x)=>n+x.steps.length,0)};
      }
    }
    out.studio.push(stats);
  }
  console.log(out.intake.length,out.intake.filter(x=>!x.reviewContextIdentical),out.studio);
  if(process.argv.includes('--record'))writeFileSync(join(base,'replay.json'),JSON.stringify(out,null,2)+'\n');
} finally {
  const created=realpathSync(tmp);
  assert.equal(dirname(created),realpathSync(tmpdir()));
  assert.match(basename(created),/^aisep-review-replay-[A-Za-z0-9]{6}$/);
  rmSync(created,{recursive:true});
}
