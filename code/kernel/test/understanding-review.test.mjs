import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { tempFile } from './database.mjs';
import { generateCandidate } from '../gen/pipeline.mjs';
import { draftNotes } from '../gen/product-review.mjs';

const text='每人可以发一份意见，不能公开名字。';
const draft='整理意见，不展示姓名。\n\n- ? 谁读到单条？\n？ 身份要公开吗？\n@ 意见收集 | 私密查看 | 意见收集';
const q={text:'谁能看到每份意见？',options:['只给组织者','全组可见'],reason:'有专人接收。'};
const reviewed={brief:'每人提交一次，姓名不公开。',decisions:[q],
  choices:[{n:2,disposition:'given',quote:'不能公开名字。',reason:'用户明确不公开。'},{n:1,question:1}],
  inferences:['提交后可判断本人是否已经提交。'],suggestions:['提交后回显完成标记。']};
function run(t,...replies){
  const calls=[],dir=dirname(tempFile(t));
  const ask=async(stage,prompt,data,retry)=>{
    calls.push({stage,data,retry});
    if(stage==='productDraft')return draft;
    if(stage!=='productReview')assert.fail('Unresolved decisions must not compile');
    return JSON.stringify(replies.shift());
  };
  const trace=[{id:'private',purpose:'check',status:'excluded',title:'Review',reason:'local only'}];
  const reviewContext=(original,notes)=>{
    assert.equal(original,text);
    assert.deepEqual(notes,{concepts:['意见收集','私密查看']});
    return {checks:['Consider access.'],practices:[],trace};
  };
  return {calls,dir,trace,promise:generateCandidate({ask,text,dir,designReview:true,reviewContext})};
}

test('free prose stays free, only explicit annotations become review references',()=>{
  assert.deepEqual(draftNotes('## 如何开始？\n- 先填表。\nWrite to A@B.\n@ #'),{concepts:[],open:[]});
  assert.deepEqual(draftNotes(draft),{concepts:['意见收集','私密查看'],open:['谁读到单条？','身份要公开吗？']});
  assert.deepEqual(draftNotes('? Who can view?\r\n? Who can view?\n@ Privacy | Team input'),
    {open:['Who can view?'],concepts:['Privacy','Team input']});
});

test('drafts may end after question lines without inventing an @ concept line',()=>{
  for (const [label,raw] of [
    ['12','## 业务理解\n? 谁能查看这条记录？'],
    ['13','业务理解\n- ? 超过数量后如何处理？'],
  ]) {
    const notes=draftNotes(raw);
    assert.deepEqual(notes.concepts,[],label);
    assert.equal(notes.open.length,1,label);
    assert.match(raw.trimEnd(),/\?[^\n]*$/u);
  }
});

test('the original, inferences, recommendations and disposition records stay distinguishable',async t=>{
  const {promise,dir,calls,trace}=run(t,{...reviewed,facts:['名字一律公开。'],knowledge:[{id:'forged'}]});
  const record=await promise;
  assert.deepEqual(calls[0].data,{text});
  assert.deepEqual(calls[1].data.open,[{n:1,text:'谁读到单条？'},{n:2,text:'身份要公开吗？'}]);
  assert.doesNotMatch(JSON.stringify(calls),/local only/);
  assert.deepEqual(record.knowledge,trace);
  assert.deepEqual(record.understanding,{facts:[text],inferences:reviewed.inferences,suggestions:reviewed.suggestions,
    concepts:['意见收集','私密查看'],choices:[{text:'谁读到单条？',disposition:'asked',question:1},
      {text:'身份要公开吗？',disposition:'given',reason:'用户明确不公开。',quote:'不能公开名字。'}]});
  assert.deepEqual(JSON.parse(readFileSync(join(dir,'intake.json'),'utf8')).understanding,record.understanding);
});

test('review can add a missed question, combine pending topics and classify a reversible decision',async t=>{
  const extra={...q,text:'每份允许改几次？'};
  const a=await run(t,{...reviewed,decisions:[q,extra],choices:[{n:1,question:1},{n:2,question:1}]}).promise;
  assert.deepEqual(a.understanding.choices.map(x=>x.question),[1,1,2]);
  const b=await run(t,{...reviewed,choices:[{n:1,question:1},{n:2,disposition:'design',reason:'公开范围确定，排版可调整。'}]}).promise;
  assert.equal(b.understanding.choices[1].disposition,'design');
});

for (const [label,change] of Object.entries({
  'missing business topic':{decisions:[],choices:[reviewed.choices[0]]},
  'invented question number':{choices:[reviewed.choices[0],{n:1,question:2}]},
  'truncated negation':{choices:[{...reviewed.choices[0],quote:'公开名字。'},reviewed.choices[1]]},
  'ambiguous attribution':{choices:[...reviewed.choices,{n:1,disposition:'outside',reason:'已排除'}]},
  'invented exclusion without explanation':{choices:[{n:2,disposition:'outside'},reviewed.choices[1]]},
}))test(`one targeted review corrects ${label} before a rule reaches the compiler`,async t=>{
  const {promise,calls}=run(t,{...reviewed,...change},reviewed);
  assert.equal((await promise).understanding.choices[0].question,1);
  assert.equal(calls.length,3);
  assert.equal(calls[2].retry,1);
  assert.equal(calls[2].data.failure.path,'choices');
});

test('a repeatedly dropped unresolved topic remains diagnosable and does not become a silent answer',async t=>{
  const bad={brief:'全组都可以看到。',decisions:[],choices:[]};
  const {promise,dir,calls}=run(t,bad,bad);
  await assert.rejects(promise,{code:'PRODUCT_REVIEW_INVALID',attempts:2});
  assert.equal(calls.length,3);
  const saved=JSON.parse(readFileSync(join(dir,'productReview-failure-2.json'),'utf8'));
  assert.deepEqual(saved.failure.unresolved.map(x=>x.text),['谁读到单条？','身份要公开吗？']);
});

for (const { language, original, complete, clipped, topic } of [
  { language: '中文', original: '如果条目为私密，则仅本人可见。限额为 1,500.50 元。不得展示姓名。',
    complete: ['如果条目为私密，则仅本人可见。', '限额为 1,500.50 元。', '不得展示姓名。'],
    clipped: ['则仅本人可见。', '限额为 1,500.50', '50 元。', '展示姓名。'], topic: '什么条件下仅本人可见？' },
  { language: 'English', original: 'Only the owner can see it, if the entry is private. The limit is 1,500.50 units. Do not show names.',
    complete: ['Only the owner can see it, if the entry is private.', 'The limit is 1,500.50 units.', 'Do not show names.'],
    clipped: ['Only the owner can see it', 'The limit is 1,500.50', '50 units.', 'show names.'], topic: 'When does the read restriction apply?' },
]) test(`review preserves complete ${language} evidence through correction and authoring`, async t => {
  const dir = dirname(tempFile(t)), calls = [];
  const marked = `${original}\n? ${topic}`;
  const rec = { brief: original, decisions: [], evidence: [...clipped, ...complete] };
  async function ask(stage, _prompt, data, retry) {
    calls.push({ stage, data, retry });
    if (stage === 'productDraft') return marked;
    if (stage === 'productReview') {
      const quote = retry ? complete[0] : clipped[0];
      return JSON.stringify({ ...rec, choices: [{ n: 1, disposition: 'given', quote }] });
    }
    assert.equal(stage, 'contract');
    throw new Error('authoring boundary checked');
  }
  await assert.rejects(generateCandidate({ ask, text: original, dir, designReview: true }), /authoring boundary checked/u);
  assert.deepEqual(calls.map(({ stage }) => stage), ['productDraft', 'productReview', 'productReview', 'contract']);
  assert.deepEqual(calls[1].data, { text: original, draft: marked, open: [{ n: 1, text: topic }] });
  assert.deepEqual(calls[2].data.failure.unresolved.map(({ n }) => n), [1]);
  assert.deepEqual(calls[3].data, { text: original, brief: original, evidence: complete });
  const intake = JSON.parse(readFileSync(join(dir, 'intake.json'), 'utf8'));
  assert.deepEqual(intake.understanding.choices, [{ text: topic, disposition: 'given', quote: complete[0] }]);
});

test('malformed optional display notes do not spend another review call', async t => {
  const { promise, calls } = run(t, { ...reviewed, removed: 'an optional display note',
    inferences: ['有明确的提交次数。', false], suggestions: { text: '可以显示成功状态。' } });
  const record = await promise;
  assert.deepEqual(calls.map(({ stage }) => stage), ['productDraft', 'productReview']);
  assert.deepEqual(record.understanding.inferences, ['有明确的提交次数。']);
  assert.deepEqual(record.understanding.suggestions, []);
  assert.equal(Object.hasOwn(record, 'removed'), false);
});

test('unusable optional metadata without a marked topic never creates an understanding record', async t => {
  const dir = dirname(tempFile(t)), stages = [];
  const ask = async stage => {
    stages.push(stage);
    if (stage === 'productDraft') return 'A form for collecting input.';
    assert.equal(stage, 'productReview');
    return JSON.stringify({ ...reviewed, choices: null, inferences: 'not a list', suggestions: false });
  };
  const record = await generateCandidate({ ask, text, dir, designReview: true });
  assert.deepEqual(stages, ['productDraft', 'productReview']);
  assert.equal(Object.hasOwn(record, 'understanding'), false);
});
