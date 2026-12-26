// Standalone offline replay. Default prints the audit. --archive creates new files only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual as equal } from 'node:util';
import { readJson, sha256, evidenceRoot } from '../../candidate-evidence.mjs';
import { root,backup,manifest,definition,refs,arms,draftNotes,engine,folder,rowsIn,review,supplied } from './run.mjs';
const [mode='--check',...rest]=process.argv.slice(2);
assert.ok(!rest.length && ['--check','--archive'].includes(mode));
const {startedAt,...sealed}=readJson(join(root,'source.json'));
assert.deepEqual(sealed,definition);
const {parseUnique}=await import(pathToFileURL(join(backup,'code/kernel/parse-unique.mjs')));
const {responseText}=await import(pathToFileURL(join(backup,'code/kernel/gen/usage.mjs')));
const serial=JSON.stringify;
const hash=v=>sha256(serial(v));
const read=file=>fs.readFileSync(file,'utf8');
const events=read(join(root,'events.jsonl')).trim().split(/\r?\n/u).map(JSON.parse);
const end=events.at(-1);
assert.equal(end.event,'end','Await original process');
const active=new Set();let peak=0;
for(const e of events){
  if(e.event==='start'){assert.ok(!active.has(e.id));active.add(e.id);peak=Math.max(peak,active.size);}
  if(e.event==='reply')assert.ok(active.delete(e.id));
}
assert.ok(!active.size && peak<=3);
const writeDisk=fs.writeFileSync,readDisk=fs.readFileSync;
const mem=new Map(), transient=join(root,'virtual-check');
const example=file=>typeof file==='string' && file.startsWith(transient+sep);
fs.writeFileSync=(file,data)=>{assert.ok(example(file));mem.set(file,Buffer.from(data));};
fs.readFileSync=(file,options)=>{
  assert.doesNotMatch(String(file),/(?:^|[\\/])(?:hold(?:\.json)?|\.env)(?:$|[\\/])/u);
  if(!example(file))return readDisk(file,options);
  assert.ok(mem.has(file));return options?mem.get(file).toString(options):mem.get(file);
};
fs.appendFileSync=fs.mkdirSync=fs.renameSync=()=>assert.fail('Offline replay attempted a write');
globalThis.fetch=()=>assert.fail('No network during replay');
syncBuiltinESMExports();

const counts=rows=>{
  const known=rows.filter(row=>Number.isSafeInteger(row.tokens)&&row.tokens>=0);
  const sum=key=>rows.every(row=>Number.isSafeInteger(row[key]))?rows.reduce((a,row)=>a+row[key],0):null;
  return {calls:rows.length,regular:rows.filter(r=>!r.retry).length,retries:rows.filter(r=>r.retry>0).length,
    tokens:sum('tokens'),knownTokens:known.reduce((n,r)=>n+r.tokens,0),unknown:rows.length-known.length,
    promptTokens:sum('promptTokens'),completionTokens:sum('completionTokens'),
    failed:rows.filter(r=>r.error||r.finish!=='stop'||r.validationFailed).length,
    invalidJson:rows.filter(r=>r.uniqueJson===false).length,validationFailures:rows.filter(r=>r.validationFailed).length};
};
const measured=rows=>({...counts(rows),sumCallMs:rows.reduce((n,r)=>n+r.ms,0)});
function disposition(result,topics) {
  const choices=result.understanding?.choices??[];
  const original=choices.slice(0,topics.length);
  assert.deepEqual(original.map(x=>x.text),topics);
  assert.ok(original.every(x=>x.disposition!=='unresolved'));
  const asked=original.filter(x=>x.disposition==='asked');
  const added=result.decisions.map((_,i)=>i+1).filter(n=>!asked.some(x=>x.question===n));
  assert.deepEqual(choices.slice(topics.length).map(c=>c.question),added);
  return {open:topics.length, routes:original.map(x=>x.question?`Q${x.question}`:x.disposition),questions:result.decisions.length,added};
}
const originals=refs.flatMap(r=>r.originals.map(o=>o.usage));
const track=Object.fromEntries(arms.map(arm=>[arm,{actual:[],drafts:[]}]));
const results=new Map(), fingerprints=new Set();
async function verify(ref,arm){
  const {id}=ref, dir=folder(arm,id), output=readJson(join(dir,'result.json'));
  const {history,total,...result}=output;
  const usage=rowsIn(dir),calls=usage.filter(r=>r.event==='call');
  assert.ok(calls.length===history.length && calls.length>=1 && calls.length<=(arm===arms[0]?1:2));
  assert.equal(total.mode,'live');assert.equal(total.calls,calls.length);
  assert.equal(total.knownTokens,counts(calls).knownTokens);assert.equal(total.tokens,counts(calls).tokens);
  const fixture=join(transient,arm,id);
  const proof=[];
  const source=arm===arms[0]?null:supplied(ref,arm);
  if(source){
    assert.deepEqual(readJson(join(dir,'supplied-draft.json')),source.proof);
    const origin=arm===arms[1]?ref.originals[0].usage:rowsIn(folder(arms[0],id))[0];
    assert.equal(origin.tokens,source.proof.tokens);
    track[arm].drafts.push(origin);
  }
  function send(input){
    const i=proof.length,u=calls[i],num=i+1;
    assert.equal(serial(input),serial(readJson(join(dir,`input-${num}.json`))));
    assert.ok(!fingerprints.has(hash(input)));fingerprints.add(hash(input));
    assert.deepEqual(history[i],{stage:input.stage,call:num,retry:i,inputSha256:hash(input)});
    assert.ok(u.call===num && u.level===id && u.mode==='live' && u.stage===input.stage && u.retry===i && u.model===manifest.request.model &&
      u.maxTokens===manifest.request.maxTokens && u.reasoningEffort===manifest.request.effort);
    const failure=fs.existsSync(join(dir,`productReview-failure-${num}.json`));
    const rawPath=`raw/${String(num).padStart(2,'0')}.txt`;
    if(u.output)assert.equal(u.output,rawPath);
    const raw=u.output?read(join(dir,rawPath)):undefined;
    let uniqueJson;
    if(arm!==arms[0] && raw!==undefined){try{parseUnique(raw);uniqueJson=true;}catch{uniqueJson=false;}}
    if(u.tokens!==null)assert.equal(u.promptTokens+u.completionTokens,u.tokens);
    track[arm].actual.push({...u,validationFailed:failure,uniqueJson});
    proof.push({call:num,retry:i,stage:u.stage,tokens:u.tokens,ms:u.ms,finish:u.finish,error:u.error,
      inputSha256:hash(input),rawSha256:raw===undefined?undefined:sha256(raw),uniqueJson,validationFailed:failure});
    if(u.error)throw Object.assign(new Error(u.error),{code:u.error});
    return responseText({content:raw,finishReason:u.finish});
  }
  let replay;
  try {
    if(!source){
      const productDraft=send(ref.draftInput);
      assert.equal(productDraft,read(join(dir,'product-draft.md')));
      replay={productDraft,...draftNotes(productDraft)};
    } else replay=await review(ref,arm,source.raw,fixture,send);
  } catch(e){
    if(!e.code || e.code==='ERR_ASSERTION'||e.syscall)throw e;
    replay={error:e.code,diagnostic:e.diagnostic??e.failure};
  }
  assert.deepEqual(JSON.parse(serial(replay)),result);
  assert.equal(proof.length,calls.length);
  for(const [path,bytes] of mem)if(path.startsWith(fixture+sep))assert.ok(bytes.equals(readDisk(join(dir,relative(fixture,path)))));
  results.set(`${arm}/${id}`,result);
  if(result.error)return {error:result.error,calls:proof};
  const {open,concepts}=draftNotes(result.productDraft);
  if(!source){
    const markers=result.productDraft.split(/\r?\n/u).filter(l=>/^\s*(?:[-*+]\s+)?[?？]\s+\S/u.test(l));
    const wouldRetrieve=engine.productReviewContext(ref.text,{concepts});
    return {open:open.length,markerLines:markers.length,concepts:concepts.length,rawDraftSha256:sha256(result.productDraft),
      ifRetrievedAgain:{checksChanged:!equal(wouldRetrieve.checks,ref.context.checks),practicesChanged:!equal(wouldRetrieve.practices,ref.context.practices),practices:wouldRetrieve.practices.map(p=>({id:p.id,version:p.version,reviewOnly:p.reviewOnly}))},calls:proof};
  }
  const input=readJson(join(dir,'input-1.json'));
  assert.equal(input.instruction,definition.prompts.reviewPrompt);
  const delta=[...new Set([...Object.keys(input.data),...Object.keys(ref.old.data)])].filter(k=>!equal(input.data[k],ref.old.data[k]));
  if(arm===arms[1])assert.deepEqual(delta,[]);
  assert.ok(delta.every(k=>['draft','open'].includes(k)));
  const parsed=parseUnique(read(join(dir,`raw/0${calls.length}.txt`)));
  const exact=Array.isArray(parsed.choices) && equal(parsed.choices.map(x=>x.n).sort((a,b)=>a-b),open.map((_,i)=>i+1));
  return {...disposition(result,open),changedDataKeys:delta,exactChoices:exact,source:source.proof,calls:proof};
}
const cases=[];
for(const ref of refs){
  const initial=ref.originals[0].raw;
  const markers=initial.split(/\r?\n/u).filter(l=>/^\s*(?:[-*+]\s+)?[?？]\s+\S/u.test(l));
  const row={id:ref.id,second:{...disposition(ref.baseline,draftNotes(initial).open),markerLines:markers.length}};
  for(const arm of arms) row[arm]=await verify(ref,arm);
  cases.push(row);
}
function usage({actual,drafts}){
  return {actual:measured(actual),suppliedDrafts:counts(drafts),logicalIncludingSuppliedDrafts:counts([...actual,...drafts])};
}
const actual=arms.flatMap(a=>track[a].actual),drafts=arms.flatMap(a=>track[a].drafts);
assert.equal(actual.length,end.regular+end.repairs);
assert.ok(end.regular<=18 && end.repairs<=12);
assert.equal(actual.filter(u=>u.retry===0).length,end.regular);
assert.equal(actual.filter(u=>u.retry>0).length,end.repairs);
const dist=(tag,k)=>cases.map(r=>r[tag][k]??null);
const byGroup=Object.fromEntries(arms.map(arm=>[arm,usage(track[arm])]));
const summary={snapshot:manifest.digest,runner:definition.script,startedAt,endedAt:end.at,wallMs:Date.parse(end.at)-Date.parse(startedAt),
  peakConcurrentCases:peak,accounting:'Actual covers new meter calls only. Supplied drafts are existing inputs, with source usage shown once per use. Logical includes those uses. The archived second baseline is listed separately.',
  second:{drafts:counts(originals.filter(u=>u.stage==='productDraft')),reviews:counts(originals.filter(u=>u.stage==='productReview')),both:counts(originals)},
  byGroup,total:usage({actual,drafts}),ids:refs.map(r=>r.id),open:{second:dist('second','open'),first:dist(arms[0],'open')},
  questions:{second:dist('second','questions'),review:dist(arms[1],'questions'),combined:dist(arms[2],'questions')},cases};

// Inspect archive marker counts before parsing. No other original is used as a model input.
const archive=readJson(join(evidenceRoot,'audit-second-dev.json'));
assert.equal(archive.manifest,manifest.digest);
summary.second.markerCheck=archive.cases.filter(r=>r.group==='C').map(c=>{
  const u=c.requests.find(q=>q.stage==='productDraft');
  assert.ok(u.mode==='live' && u.call===1 && /^\d\d$/u.test(c.id));
  const text=read(join(evidenceRoot,'second/dev/C',c.id,'raw/01.txt'));
  assert.equal(sha256(text),u.rawSha256);
  return {id:c.id,rawLines:text.split(/\r?\n/u).filter(l=>/^\s*(?:[-*+]\s+)?[?？]\s+\S/u.test(l)).length,parsed:draftNotes(text).open.length};
});
assert.equal(summary.second.markerCheck.length,16);
const lines=['# 六题原文与实测结果','',
  '每题按 second、①、②、③ 排列。①只起草。②、③共用复核指令和原有参考，分别使用 second 和①的草案。问题及选项按原顺序展示，首项理由来自对应模型回复。分歧去向按草案出现顺序排列，复核补问另列。','',
  '[诊断结论](./report.md) · [提示和冻结摘要](./source.json) · [计量与逐次校验](./summary.json)',''];
const plain=s=>String(s).replace(/\s+/gu,' ').trim().replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replace(/[\\`*_\[\]]/gu,'\\$&');
const pathLabel={design:'设计',given:'原话已定',outside:'范围外',deferred:'暂缓'};
function intake(title,dir,r,info){
  lines.push(`### [${title}](./${dir}/result.json)`,'');
  if(r.error){lines.push(`失败 ${r.error}`,'');return;}
  lines.push(`**最终理解**　${plain(r.brief)}`,'');
  const routes=info.routes.map((route,i)=>`${i+1} → ${pathLabel[route]??route}`);
  lines.push(`草案分歧去向　${routes.join(' ｜ ')||'无'}　复核补问　${info.added.map(i=>'Q'+i).join('、')||'无'}`,'');
  if(!r.decisions.length)lines.push('没有追问。','');
  for(const [i,q] of r.decisions.entries())lines.push(`- **Q${i+1}** ${plain(q.text)}`,
    `  - ${q.options.map((v,j)=>`${j+1}）${plain(v)}`).join(' ｜ ')}`,`  - 首项理由　${plain(q.reason)}`);
  if(r.decisions.length)lines.push('');
}
for(const [i,ref] of refs.entries()){
  const {id,text,baseline}=ref, s=cases[i], oldDir=`../../second/dev/C/${id}`;
  const [a,b,c]=arms.map(arm=>results.get(`${arm}/${id}`));
  lines.push(`## ${id}`,'',plain(text),'',`[原草案](./${oldDir}/product-draft.md)　${plain(ref.old.data.open[0].text)}`,'');
  intake('second 原复核',oldDir,baseline,s.second);
  lines.push(`### [① 新草案](./${arms[0]}/${id}/product-draft.md)`,'');
  if(a.error)lines.push(`失败 ${a.error}`);
  else if(!a.open.length)lines.push('没有标出分歧。');
  else for(const [n,topic] of a.open.entries())lines.push(`${n+1}. ${plain(topic)}`);
  lines.push('');
  intake('② 原草案和新复核',`${arms[1]}/${id}`,b,s[arms[1]]);
  intake('③ 新草案和新复核',`${arms[2]}/${id}`,c,s[arms[2]]);
}
const artifacts={'summary.json':JSON.stringify(summary,null,2)+'\n','contrast.md':lines.join('\n')};
if(mode==='--archive') {
  for(const file of Object.keys(artifacts)) assert.ok(!fs.existsSync(join(root,file)),`Existing ${file}`);
  for(const [name,bytes] of Object.entries(artifacts))writeDisk(join(root,name),bytes,{flag:'wx'});
}
for(const [name,bytes] of Object.entries(artifacts))if(fs.existsSync(join(root,name)))assert.equal(sha256(read(join(root,name))),sha256(bytes));
console.log(JSON.stringify({snapshot:summary.snapshot,open:summary.open,questions:summary.questions,total:summary.total,
  mismatches:cases.flatMap(c=>arms.filter(a=>c[a].exactChoices===false).map(a=>[c.id,a])),
  referencesIfReselected:cases.filter(c=>c[arms[0]].ifRetrievedAgain?.practicesChanged).map(c=>c.id),
  hashes:Object.fromEntries(Object.entries(artifacts).map(([name,data])=>[name,sha256(data)]))},null,2));
