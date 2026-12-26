// Six development cases, three interventions. Only --live can call the product meter.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { frozenCandidate, verifySnapshot } from '../../freeze-candidate.mjs';
import { evidenceRoot as study, repo, main, readCases, readJson, sha256, writeJson } from '../../candidate-evidence.mjs';

export const root = import.meta.dirname;
export const { manifest, backup } = frozenCandidate('second');
assert.equal(manifest.digest, '63194255c5441c4b45d8fb959ed2c65bae11d35a5060f522df3da32db47ee2ef');
const from = file => import(pathToFileURL(join(backup, file)).href);
const harness = name => from(join(relative(repo, study), name));
const { productionRequest, loadProduction, evaluateIntake } = await harness('candidate-run.mjs');
const { receiptReader, successfulReply } = await harness('candidate-evidence.mjs');
const { productDraftPrompt, productReviewPrompt, draftNotes } = await from('code/kernel/gen/product-review.mjs');
export { draftNotes };
export const engine = await loadProduction();
const end = productDraftPrompt.lastIndexOf('\n\n');
const first = productReviewPrompt.indexOf('\n\n');
const protocol = productReviewPrompt.indexOf('\n\n输出一个 JSON 对象');
assert.ok(end > 0 && first > 0 && protocol > first);
const draftPrompt = productDraftPrompt.slice(0, end) + `

在正文后，只标出首次主流程必须决定的真实分歧。可能没有，也可能有多个。先用普通的、有效的输入走完一次，只有缺少的决定导致两种合理而不同的业务结果才记。每个分歧单独一行以“? ”开头，说明同一次操作的两种不同后果。没有就直接进入概念行。最后一行用“@ ”开头，以竖线分隔几个具体的业务概念，供检索参考。不输出内部推理。`;
const reviewPrompt = productReviewPrompt.slice(0, first) + `

从空库开始，用普通、有效的输入走完一次。必需的初始数量和名录从哪里来、谁来提供，要说得通。只问原话未定、会让同一次正常操作产生两种合理且重要的不同结果的选择。正常主路径明确时，不问非法输入、可逆的交互习惯或系统能自行处理的操作。

现实参与者未必是登录角色。一人操作一个共享物件时不用分配权限。确有不同办理分工且影响结果才问。问谁负责时，不附带规定他人能看什么。

若须逐件管理，用两件同名的对象检验每种方案。对其中一件重复操作，再操作另一件。只有始终保证原话约束的方案才能进题卡。每个选项完整回答本题，跨题任意组合也要成立。总共零到四题。` + productReviewPrompt.slice(protocol);
export const prompts = { originalDraft: productDraftPrompt, draftPrompt, originalReview: productReviewPrompt, reviewPrompt };
const cases = readCases(study, 'dev', '05,06,07,09,13,16').map(({id,text}) => ({id,text}));
const read = receiptReader(study);
const serial = JSON.stringify;
const hash = input => sha256(serial(input));
const scoped = (text, stage, instruction, data, retry=0) => productionRequest(text, stage, instruction, data, retry);
const seen = new Set();
export const arms = ['1-draft', '2-review', '3-combined'];
export const refs = cases.map(({id,text}) => {
  const c = read('second/dev','C',id), d = read('second/dev','D',id);
  for (const row of [c,d]) {
    assert.equal(row.source.digest, manifest.digest);
    assert.ok(!row.result.error && row.result.total.complete && row.attempts.length === 2);
  }
  const [initial, old] = c.attempts.map(a => a.input);
  const originals = c.attempts.map(a => successfulReply(read,c,a.input));
  assert.equal(serial(initial), serial(scoped(text,'productDraft',productDraftPrompt,{text})));
  assert.equal(old.instruction, productReviewPrompt);
  assert.equal(old.data.text, text);
  assert.equal(old.data.draft, originals[0].raw);
  assert.equal(old.data.practices.length, 0);
  assert.equal(old.data.open.length, 1);
  for (const [i,a] of d.attempts.entries()) {
    assert.equal(serial(a.input), serial(c.attempts[i].input));
    assert.equal(successfulReply(read,d,a.input).raw, originals[i].raw);
    seen.add(hash(a.input));
  }
  const context = { checks:old.data.checks, practices:old.data.practices, trace:c.result.knowledge };
  const draftInput = scoped(text,'productDraft',draftPrompt,{text});
  return { id,text,initial,old,draftInput,context,originals,baseline:c.result };
});

export function reviewData(ref, raw) {
  const open = draftNotes(raw).open.map((text,i) => ({n:i+1,text}));
  return {text:ref.text, draft:raw, ...(open.length && {open}), practices:ref.context.practices, checks:ref.context.checks};
}

// The product sees a supplied draft. Its frozen reader creates open, checks the
// review, and generates the original correction only after a recorded failure.
export async function review(ref, arm, raw, dir, send) {
  assert.ok(arm === arms[1] || arm === arms[2]);
  const expected = reviewData(ref,raw);
  if (arm === arms[1]) assert.equal(serial(expected),serial(ref.old.data));
  let supplied = false, calls = 0;
  const result = await evaluateIntake({ ...engine, productReviewContext: () => ref.context }, {
    group:'C', text:ref.text, dir,
    send(input) {
      if (input.stage === 'productDraft') {
        assert.ok(!supplied && !calls && serial(input) === serial(ref.initial));
        supplied = true;
        return raw;
      }
      const {stage,instruction,data,retry} = input;
      assert.ok(supplied && stage === 'productReview' && retry === calls && retry <= 1);
      const { previousOutput,failure,...base } = data;
      assert.equal(serial(base),serial(expected));
      if (!retry) {
        assert.equal(instruction, productReviewPrompt);
        assert.equal(serial(data),serial(expected));
      } else {
        assert.ok(instruction.startsWith(productReviewPrompt+'\n') && failure && typeof previousOutput === 'string');
        assert.deepEqual(readJson(join(dir,'productReview-failure-1.json')), {failure,previousOutput});
      }
      calls++;
      return send(scoped(ref.text, stage, reviewPrompt + instruction.slice(productReviewPrompt.length), data, retry));
    },
  });
  assert.ok(calls && result.productDraft === raw && result.brief);
  assert.deepEqual(result.knowledge, ref.context.trace);
  return result;
}

export const definition = {
  study:'second/dev', snapshot:manifest.digest, production:manifest.productionDigest,
  request:manifest.request, script:sha256(fs.readFileSync(import.meta.filename)),
  maxNewFirstAttempts:18, maxRepairsPerReview:1, concurrentCases:3,
  arms: { '1-draft':'draft only, new final paragraph', '2-review':'review only, original draft and references',
    '3-combined':'review only, arm 1 draft, arm 2 instructions and same archived references' },
  prompts, promptHashes:Object.fromEntries(Object.entries(prompts).map(([k,p])=>[k,sha256(p)])),
  cases:refs.map(r=>({id:r.id, original:r.originals.map(o=>o.proof), referenceSha256:hash(r.context), newDraftInput:hash(r.draftInput)})),
};
async function preflight() {
  assert.equal(refs.length,6);
  assert.deepEqual(draftPrompt.split('\n\n').slice(0,-1),productDraftPrompt.split('\n\n').slice(0,-1));
  assert.equal(reviewPrompt.slice(reviewPrompt.indexOf('\n\n输出一个 JSON 对象')), productReviewPrompt.slice(protocol));
  assert.notEqual(draftPrompt,productDraftPrompt);
  assert.notEqual(reviewPrompt,productReviewPrompt);
  assert.throws(()=>scoped('x','productReview',reviewPrompt,{text:'x', nested:[{gold:'x'}]}));
  const mem = new Map(), dir = join(root,'virtual');
  const saved = {readFileSync:fs.readFileSync, writeFileSync:fs.writeFileSync};
  const fetch = globalThis.fetch;
  try {
    globalThis.fetch = () => assert.fail('Network in preflight');
    fs.writeFileSync = (file,bytes) => { assert.ok(file.startsWith(dir + sep)); mem.set(file,bytes); };
    fs.readFileSync = (file,...args) => mem.has(file) ? mem.get(file) : saved.readFileSync(file,...args);
    syncBuiltinESMExports();
    for (const ref of refs) {
      const {id,old,initial,originals} = ref;
      assert.equal(serial({...ref.draftInput,instruction:initial.instruction}),serial(initial));
      const check = await review(ref,arms[1],originals[0].raw,join(dir,id),input=>{
        assert.equal(serial(input),serial({...old,instruction:reviewPrompt}));
        assert.ok(!seen.has(hash(input)));
        return originals[1].raw;
      });
      assert.deepEqual(check.decisions,ref.baseline.decisions);
      assert.equal(check.brief,ref.baseline.brief);
    }
    for (const n of [0,2]) {
      let counter = 0;
      const fake = ['Simple task', ...Array.from({length:n},(_,i)=>`? Topic ${i+1}`),'@ Action'].join('\n');
      const output = await review(refs[0],arms[2],fake,join(dir,`mock-${n}`),input=>{
        assert.equal(input.data.open?.length ?? 0,n);
        assert.equal(input.retry,counter++);
        if (!input.retry) return 'broken';
        assert.equal(input.data.previousOutput,'broken');
        return serial({decisions:[],choices:(input.data.open??[]).map(({n})=>({n,disposition:'design',reason:'Reversible'})),brief:'Example.'});
      });
      assert.equal(counter,2);
      assert.equal(output.understanding.choices.length,n);
    }
  } finally {
    Object.assign(fs,saved);
    globalThis.fetch=fetch;
    syncBuiltinESMExports();
  }
}

export const rowsIn = dir => fs.readFileSync(join(dir,'usage.jsonl'),'utf8').trim().split(/\r?\n/u).filter(Boolean).map(JSON.parse);
export const folder = (arm,id) => join(root,arm,id);
export function supplied(ref,arm) {
  if (arm===arms[1]) return {raw:ref.originals[0].raw, proof:ref.originals[0].proof};
  assert.equal(arm,arms[2]);
  const dir=folder(arms[0],ref.id), result=readJson(join(dir,'result.json'));
  assert.ok(!result.error && result.total.complete && result.total.calls===1);
  const [u]=rowsIn(dir);
  assert.ok(u.mode==='live' && u.event==='call' && u.call===1 && u.level===ref.id && u.stage==='productDraft' && !u.retry &&
    !u.error && u.finish==='stop' && u.output==='raw/01.txt' && Number.isSafeInteger(u.tokens) && u.tokens>=0 &&
    u.maxTokens===manifest.request.maxTokens && u.model===manifest.request.model && u.reasoningEffort===manifest.request.effort);
  assert.equal(serial(readJson(join(dir,'input-1.json'))),serial(ref.draftInput));
  const raw=fs.readFileSync(join(dir,u.output),'utf8');
  assert.ok(raw.trim() && raw===result.productDraft && raw===fs.readFileSync(join(dir,'product-draft.md'),'utf8'));
  return {raw,proof:{scope:'diagnosis/open-count',group:arms[0],id:ref.id,sourceCall:1,sourceInput:1,stage:u.stage,retry:0,
    tokens:u.tokens,maxTokens:u.maxTokens,inputSha256:hash(ref.draftInput),rawSha256:sha256(raw)}};
}

async function live() {
  const { createMeter } = await from('code/kernel/gen/usage.mjs');
  const { loadEnvFile,resolveModelConfig } = await from('code/agent-v1/server/model.mjs');
  const published = join(root,'source.json');
  for (const name of ['source.json','events.jsonl',...arms]) assert.ok(!fs.existsSync(join(root,name)),`Existing ${name}`);
  assert.ok(!fs.existsSync(join(backup,'code/.env')));
  const env=loadEnvFile(join(repo,'code/.env'),{...process.env});
  const config=resolveModelConfig(env);
  assert.ok(config.model===manifest.request.model && config.apiKey,'Configured product client required');
  // Reuse the frozen runner's configuration path. No configuration enters the study files.
  function meterFor(dir) {
    const keys=['DEEPSEEK_API_KEY','DEEPSEEK_BASE_URL','AISEP_V1_MODEL','AISEP_V1_MODEL_TIMEOUT_MS','AISEP_V1_MODEL_RETRIES'];
    const prior=keys.map(k=>[k,process.env[k]]);
    try {
      for(const k of keys) if(env[k]!==undefined) process.env[k]=env[k];
      return createMeter(dir);
    } finally {
      for(const [k,v] of prior) { if(v===undefined) delete process.env[k]; else process.env[k]=v; }
    }
  }
  verifySnapshot(backup,study,manifest);
  writeJson(published,{...definition,startedAt:new Date().toISOString()});
  fs.writeFileSync(join(root,'events.jsonl'),'',{flag:'wx'});
  for (const arm of arms) fs.mkdirSync(join(root,arm));
  const log=event=>{
    const line=serial({at:new Date().toISOString(),...event});
    fs.appendFileSync(join(root,'events.jsonl'),line+'\n');console.log(line);
  };
  let regular=0,repairs=0,stop=false;
  async function run(ref,arm) {
    const {id}=ref;
    const dir=folder(arm,id);
    const isDraft=arm===arms[0];
    const prior=isDraft ? null : supplied(ref,arm);
    fs.mkdirSync(dir);
    if(prior) writeJson(join(dir,'supplied-draft.json'),prior.proof);
    const meter=meterFor(dir), request=meter.forLevel(id);
    const history=[];
    async function send(input) {
      verifySnapshot(backup,study,manifest);
      assert.equal(sha256(fs.readFileSync(import.meta.filename)),definition.script);
      const {stage,instruction,data,retry}=input;
      assert.equal(stage,isDraft?'productDraft':'productReview');
      assert.equal(retry,history.length);
      assert.ok(!retry || (!isDraft && retry===1 && fs.existsSync(join(dir,'productReview-failure-1.json'))));
      assert.ok(!seen.has(hash(input)),'Duplicate request blocked');
      if(!retry) assert.ok(++regular<=18); else assert.ok(++repairs<=12);
      seen.add(hash(input));
      const call=retry+1;
      writeJson(join(dir,`input-${call}.json`),input);
      history.push({stage,call,retry,inputSha256:hash(input)});
      log({arm,id,stage,retry,event:'start'});
      try { return await request(stage,instruction,data,retry,{effort:'high'}); }
      finally {
        const u=rowsIn(dir).find(r=>r.event==='call' && r.call===call);
        log({arm,id,stage,retry,event:'reply',tokens:u?.tokens??null,ms:u?.ms,finish:u?.finish,error:u?.error});
      }
    }
    let result;
    try {
      if(isDraft) {
        const productDraft=await send(ref.draftInput);
        if(!productDraft?.trim()) throw Object.assign(new Error('Empty draft'),{code:'PRODUCT_DRAFT_INVALID'});
        fs.writeFileSync(join(dir,'product-draft.md'),productDraft,{flag:'wx'});
        result={productDraft,...draftNotes(productDraft)};
      } else result=await review(ref,arm,prior.raw,dir,send);
    } catch (e) {
      if(!e.code || e.code==='ERR_ASSERTION'||e.syscall) throw e;
      result={error:e.code,diagnostic:e.diagnostic??e.failure};
    }
    verifySnapshot(backup,study,manifest);
    const total=meter.summary();
    writeJson(join(dir,'result.json'),{...result,history,total});
    log({arm,id,event:'done',error:result.error,calls:total.calls,tokens:total.tokens,
      open:result.open?.length??(prior?draftNotes(prior.raw).open.length:undefined),questions:result.decisions?.length});
    if(total.stopped && total.stopped!=='MODEL_ERROR') stop=true;
    return !result.error;
  }
  const queue=refs.slice();
  async function worker(){
    while(!stop && queue.length){
      const ref=queue.shift();
      const ready=await run(ref,arms[0]);
      if(!stop) await run(ref,arms[1]);
      if(!stop && ready) await run(ref,arms[2]);
    }
  }
  await Promise.all([worker(),worker(),worker()]);
  log({event:'end',regular,repairs,stop});
}
if(main(import.meta.url)) {
  const [mode,...rest]=process.argv.slice(2);
  assert.ok(!rest.length && ['--check','--live'].includes(mode),'Use --check or --live');
  await preflight();
  console.log('Offline preflight passed',refs.map(r=>r.id).join(','),definition.promptHashes);
  if(mode==='--live') await live();
}
