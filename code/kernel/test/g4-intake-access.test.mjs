import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checked, receive } from '../gen/contract-helpers.mjs';
import { reviewProduct } from '../gen/product-intake.mjs';
import { draftNotes, productDraftPrompt, productReviewPrompt, traceReview } from '../gen/product-review.mjs';
import { intakeEvidence } from '../gen/product-intake.mjs';

const root = tmpdir();
const q = {text:'谁能提交，其他人何时能读到同一条？', options:['相关人员可提交并查看','仅本人可提交和查看'], reason:'相关人员可协同处理。'};
const context = async () => ({ templateChecks:[{sourceId:'compact-intake-restraint',text:'精简外围问题。'}],
  decisionGuidance:[{id:'suggestion',text:'建议仅关注显示方式。'}] });

test('draft and reviewer explicitly compare consequential access, without treating a suggestion as an answer', () => {
  for (const prompt of [productDraftPrompt, productReviewPrompt]) {
    assert.match(prompt, /同一条记录/u);
    assert.match(prompt, /不同合理/u);
    assert.match(prompt, /原话/u);
  }
  assert.match(productDraftPrompt, /\[access\]/u);
  assert.match(productReviewPrompt, /优先/u);
  assert.match(productReviewPrompt, /个人工具/u);
  assert.match(productReviewPrompt, /展示/u);
  for (const prompt of [productDraftPrompt, productReviewPrompt]) {
    assert.match(prompt, /提供登录不等于必须登录/u);
  }
});

test('labelled access topics retain structured provenance through deduplication', () => {
  assert.deepEqual(draftNotes('? [access] Who may create and view the same record?\n? Who may create and view the same record?\n@ records'),
    {concepts:['records'],open:['Who may create and view the same record?'],access:['Who may create and view the same record?']});
});

test('actual draft suffix tags retain access provenance and cannot be deferred', () => {
  const draft = '? 所有已登录使用者都能发布留言，还是只有特定角色能发布——不同范围决定谁能产生留言记录。[access]';
  const notes = draftNotes(draft);
  assert.deepEqual(notes, {
    concepts:[],
    open:['所有已登录使用者都能发布留言，还是只有特定角色能发布——不同范围决定谁能产生留言记录。'],
    access:['所有已登录使用者都能发布留言，还是只有特定角色能发布——不同范围决定谁能产生留言记录。'],
  });
  assert.throws(() => traceReview({text:'我想做一个轻量的留言板软件。',notes,evidence:intakeEvidence,
    decisions:[],value:{choices:[{n:1,disposition:'deferred',reason:'Later.'}]}}), /UNRESOLVED_TOPIC/u);
});

test('a labelled consequential divergence cannot be deferred or converted into an optional question', () => {
  const notes = draftNotes('? [access] Who can submit and view each record?');
  const args = {text:'A shared planning tool.', notes, evidence:intakeEvidence};
  for (const disposition of ['outside','deferred','design']) {
    assert.throws(() => traceReview({...args, decisions:[], value:{choices:[{n:1,disposition,reason:'Not needed.'}]}}),
      /UNRESOLVED_TOPIC/u);
  }
  assert.throws(() => traceReview({...args, decisions:[{...q,optional:true}],value:{choices:[{n:1,question:1}]}}),
    /UNRESOLVED_TOPIC/u);
  assert.equal(traceReview({...args, decisions:[q],value:{choices:[{n:1,question:1}]}}).choices[0].disposition,'asked');
});

test('an explicit choice from the original and a personal tool do not get an invented question', () => {
  const text = 'Only members may submit and view each record.';
  const notes = draftNotes('? [access] Who can submit and view each record?');
  const result = traceReview({text,notes,decisions:[],evidence:intakeEvidence,
    value:{choices:[{n:1,disposition:'given',quote:text}]}});
  assert.equal(result.choices[0].disposition,'given');
  assert.deepEqual(draftNotes('Just a private unit converter.\n@ conversion'),{concepts:['conversion'],open:[]});
});

test('draft to review keeps access evidence and corrects a suppressed question with the existing retry', async () => {
  mkdirSync(root,{recursive:true});
  const dir = mkdtempSync(join(root,'intake-test-'));
  const calls = [];
  try {
    const text='A shared scheduling tool for an organization.';
    const ask = async (stage,prompt,data,retry=0) => {
      calls.push({stage,prompt,data:structuredClone(data),retry});
      if(stage==='productDraft') return '? Who can submit and view the same record? [access]\n@ schedule';
      return JSON.stringify(retry
        ? {brief:'Participants work with scheduled entries.',decisions:[q],choices:[{n:1,question:1}]}
        : {brief:'Participants work with scheduled entries.',decisions:[],choices:[{n:1,disposition:'deferred',reason:'Display first.'}]});
    };
    const result=await reviewProduct({ask,dir,text,reviewContext:context,checked,receive});
    assert.deepEqual(calls.map(x=>x.stage),['productDraft','productReview','productReview']);
    assert.equal(calls[1].data.open[0].kind,'access');
    assert.equal(calls[1].data.decisionGuidance[0].id,'suggestion');
    assert.match(calls[1].prompt,/权限.*优先|优先.*权限/u);
    assert.equal(calls[2].data.failure.path,'choices');
    assert.equal(result.decisions.length,1);
    assert.equal(result.understanding.choices[0].disposition,'asked');
    assert.equal(Object.hasOwn(result.decisions[0],'answer'),false);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('simulated multilingual cross-domain intake keeps explicit, unresolved and personal scopes distinct', async () => {
  const cases = [
    {text:'团队成员登记设备借用，大家查看借用记录。',
      draft:'? [access] 哪些人可登记，哪些人可读取同一记录？\n@ 借用',
      choices:[{n:1,question:1}], decisions:[q], expected:1},
    {text:'Members submit their own expense entries; only the submitter and the finance team may view them.',
      draft:'? [access] Who may submit and view the same record?\n@ expenses',
      choices:[{n:1,disposition:'given',quote:'Members submit their own expense entries; only the submitter and the finance team may view them.'}], decisions:[], expected:0},
    {text:'个人自用的单位换算器，输入长度后显示结果。',
      draft:'输入长度，显示换算结果。\n@ 长度', choices:[], decisions:[], expected:0},
  ];
  mkdirSync(root,{recursive:true});
  for (const sample of cases) {
    const dir=mkdtempSync(join(root,'intake-cases-')), calls=[];
    try {
      const ask=async(stage,prompt,data)=>{
        calls.push({stage,data:structuredClone(data)});
        if(stage==='productDraft') return sample.draft;
        return JSON.stringify({brief:'Use the stated workflow.',choices:sample.choices,decisions:sample.decisions});
      };
      const result=await reviewProduct({ask,dir,text:sample.text,reviewContext:context,checked,receive});
      assert.deepEqual(calls.map(x=>x.stage),['productDraft','productReview']);
      assert.equal(result.decisions.length,sample.expected);
      assert.equal(calls[1].data.text,sample.text);
      assert.ok(result.decisions.every(item=>!Object.hasOwn(item,'answer')));
      if(sample.expected===0) assert.equal(result.decisions.length,0);
    } finally { rmSync(dir,{recursive:true,force:true}); }
  }
});
