// Recompute paid calls from source ledgers. Never re-charge cached drafts to the physical total.
import {readFileSync,writeFileSync,readdirSync,existsSync} from 'node:fs';
import {join,sep} from 'node:path';
import assert from 'node:assert/strict';
const root=import.meta.dirname;
const get=f=>JSON.parse(readFileSync(join(root,f),'utf8'));
const rate=get('judgments.json');
const linked={review:'draft',guided:'draft',focus:'draft','old-guided':'old-draft',necessary:'scene',responsibility:'scene',priority:'scene',consequence:'scene','responsibility-hold':'hold-final','consequence-hold':'hold-final','priority-hold':'hold-final','scoring-final':'scene','old-final':'scene-old',calibration:'unseen-final',recheck:'hold-final','guard-check':'scene-old'};
const sum=rows=>({calls:rows.length,tokens:rows.reduce((n,r)=>n+r.tokens,0),sumCallMs:rows.reduce((n,r)=>n+r.ms,0),retryCalls:rows.filter(r=>r.retry>0).length,clipped:rows.filter(r=>r.finish==='length').length});
const rows=[];
for(const file of readdirSync(root,{recursive:true}).sort().filter(x=>x.endsWith('usage.jsonl'))){
 const path=file.split(sep).join('/');const [run,id]=path.split('/');
 for(const line of readFileSync(join(root,file),'utf8').trim().split('\n')){
  const row=JSON.parse(line);assert.equal(row.mode,'live');assert.equal(row.event,'call');assert.equal(row.model,'deepseek-flash');assert.ok(Number.isFinite(row.tokens)&&Number.isFinite(row.ms));
  assert.ok(existsSync(join(root,file,'..',row.output)));
  rows.push({...row,run,id,path});
 }
}
const result={paid:sum(rows),notes:rate.criterion,groups:{}};
for(const run of new Set(rows.map(r=>r.run))){
 const own=rows.filter(r=>r.run===run);const ids=[...new Set(own.map(r=>r.id))].sort();
 const parent=linked[run];const reused=rows.filter(r=>r.run===parent&&ids.includes(r.id)&&r.stage==='productDraft');
 if(parent)assert.equal(reused.length,ids.length);
 const g=result.groups[run]={paid:sum(own),logical:sum([...own,...reused]),...(parent&&{draftSource:parent}),items:[]};
 if(rate[run])assert.equal(rate[run].length,ids.length);
 for(const [i,id] of ids.entries()){
  const path=`${run}/${id}/result.json`;const r=existsSync(join(root,path))?get(path):undefined;
  const item={id,...sum(own.filter(c=>c.id===id)),...(r?{questions:r.decisions?.length??(r.brief?0:null),file:path}:{})};
  if(rate[run])[item.meets,item.comment]=rate[run][i];
  if(r?.error)throw Error(path+' '+r.error);
  g.items.push(item);
 }
 if(g.items.every(i=>typeof i.questions==='number'))g.questions=g.items.reduce((n,x)=>n+x.questions,0);
 if(rate[run])g.meets=g.items.filter(i=>i.meets).length;
 if(run.startsWith('studio-')){
  const {turns}=get(run+'/turns.json'); const source=get(run+'/opening/intake.json');g.questions=source.decisions.length;
  const trial=get(run+'/browser.json');assert.equal(trial.passed,true);assert.equal(trial.conversationPosts??trial.post,0);assert.deepEqual(trial.errors,[]);
  g.elapsedMs=turns.map(t=>t.durationMs);g.trial=turns.map(t=>t.result.trialWork);
  g.scenarios=get(run+'/'+(turns.length===2?'answer':'opening')+'/comparison.json').passedIds.length;
  assert.equal(g.trial.reduce((n,t)=>n+t.knownTokens,0),own.filter(r=>r.stage!=='translation').reduce((n,r)=>n+r.tokens,0));
 }
 console.log(run,g.paid.calls,g.paid.tokens,g.logical.tokens,g.questions??'-',g.meets??'-');
}
console.log(result.paid);
if(process.argv.includes('--record'))writeFileSync(join(root,'results.json'),JSON.stringify(result,null,2)+'\n');
else assert.deepEqual(result,get('results.json'));
