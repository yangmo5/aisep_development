import assert from 'node:assert/strict';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { generateCandidate } from '../gen/pipeline.mjs';
import { contractPrompt } from '../gen/prompts.mjs';
import { validateContract } from '../runtime/contract.mjs';
import { compileExpression } from '../runtime/expression.mjs';
import { tempFile } from './database.mjs';
import { example } from './example.mjs';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const archived = fileURLToPath(new URL('../../../proposal/evidence/2026-12-21-G2/live/', import.meta.url));

test('contract errors preserve existing paths and carry the precise failing subexpression', () => {
  for (const [ast, path, reason] of [
    [['and', true, ['not', 1]], 'bound.check[2][1]', /not.*boolean.*number/],
    [['eq', ['sum', 'item', ['row','qty'], true], 1], 'bound.check[1][2]', /sum.*boolean.*number.*whereBooleanExpr.*numberValueExpr/],
    [['eq', ['sum', 'item', true, 'qty'], 1], 'bound.check[1][3]', /sum.*number.*string.*whereBooleanExpr.*numberValueExpr/],
    [['eq', ['sum', 'item', ['row','qty']], 1], 'bound.check[1]', /sum.*3.*2.*whereBooleanExpr.*numberValueExpr/],
    [['gt', ['row','qty'], 0], 'bound.check[1]', /row.*exists.*count.*sum/],
    [['eq', ['add', 1], 2], 'bound.check[1]', /add.*2.*1/],
    [['eq', ['if', true, 1, 'x'], 0], 'bound.check[1][3]', /if.*number.*string/],
    [['eq', 1, true], 'bound.check[2]', /eq.*number.*boolean/],
    [['gt', false, true], 'bound.check[1]', /gt.*number.*string.*boolean/],
    [['eq', ['count','item',['row','unknown']], 0], 'bound.check[1][2][1]', /row.*unknown/],
  ]) {
    const contract = example();
    contract.invariants[0].check = ast;
    assert.throws(() => validateContract(contract), e => {
      assert.equal(e.code, 'EXPRESSION');
      assert.equal(e.path, 'bound.check');
      assert.equal(e.diagnostic?.path, path);
      assert.match(e.diagnostic.reason, reason);
      return true;
    }, JSON.stringify(ast));
  }
});

test('schema failures keep their JSON path and explain an extra operator wrapper', () => {
  const c = example();
  c.commands[1].guard = [c.commands[1].guard];
  assert.throws(() => validateContract(c), e => {
    assert.equal(e.code, 'CONTRACT');
    assert.equal(e.path, '$.commands[1].guard[0]');
    assert.equal(e.diagnostic?.path, e.path);
    assert.match(e.diagnostic.reason, /运算符.*数组/);
    return true;
  });
});

test('the real contract correction receives a diagnostic rather than an opaque type error', async t => {
  const contract = read(new URL('../gen/library.json', import.meta.url));
  const bad = structuredClone(contract);
  bad.commands[0].guard = ['not', 1];
  const calls = [];
  const result = await generateCandidate({ text:contract.sources[0].text, dir:dirname(tempFile(t)),
    ask:async (stage, prompt, data, retry) => {
      calls.push({stage, data});
      return JSON.stringify(retry ? contract : bad);
    } });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].data.failure.path, `${contract.commands[0].id}.guard[1]`);
  assert.match(calls[1].data.failure.reason, /not.*boolean.*number/);
  assert.ok(result.report.passed);
});

test('the aggregation and nonnegative integer quotient examples in the prompt are executable', () => {
  const scope = { entities:[{ id:'loan', fields:[{id:'units',type:'integer'}, {id:'returned',type:'boolean'}] }] };
  const ctx = { state:{ loan:[{units:7,returned:false},{units:5,returned:true},{units:4,returned:false}] } };
  for (const [op, expected] of [['sum',11], ['div',3]]) {
    const line = contractPrompt.split('\n').find(line => line.startsWith(`示例表达式 ["${op}"`));
    assert.ok(line, op);
    assert.equal(compileExpression(JSON.parse(line.slice('示例表达式 '.length)), scope).read(ctx), expected);
  }
});

// The large raw captures are retained locally, outside the tracked evidence receipt.
test('G2 final rejected contracts still fail, with a useful location for every original reply',
  {skip: !existsSync(archived) && 'G2 raw captures are not present in this checkout'}, () => {
    const files = globSync('*/run-*/L*/contract-failure-2.json', {cwd:archived});
    assert.equal(files.length, 17);
    const counts = {sum:0, scope:0, schema:0};
    for (const file of files) {
      const path = join(archived, file);
      const {previousOutput} = read(path);
      const raw = join(dirname(dirname(path)), 'raw');
      assert.ok(globSync('*.txt', {cwd:raw}).some(f => readFileSync(join(raw,f),'utf8') === previousOutput), file);
      const candidate = JSON.parse(previousOutput);
      assert.throws(() => validateContract(candidate.contract ?? candidate), e => {
        assert.ok(e.diagnostic?.reason, file);
        const {path:at, reason} = e.diagnostic;
        if (e.code === 'CONTRACT') {
          assert.equal(at, '$.commands[2].guard[0]');
          assert.match(reason, /运算符.*数组/);
          counts.schema++;
        } else {
          assert.equal(e.code, 'EXPRESSION');
          assert.ok(at.startsWith(e.path+'['), file);
          if (e.path.endsWith('.check')) {
            assert.match(reason, /row.*exists.*count.*sum/);
            counts.scope++;
          } else {
            assert.match(reason, /sum.*whereBooleanExpr.*numberValueExpr/);
            counts.sum++;
          }
        }
        return true;
      }, file);
    }
    assert.deepEqual(counts, {sum:11, scope:5, schema:1});
  });

test('a target mismatch reports the last same-identity detail observation without changing the failed check', async t=>{
  const c=example();
  const actor={id:'a',roles:['member']};
  c.queries[0].where=['row','active'];
  c.queries[0].fields=['_id','qty'];
  const op=c.commands[1];
  op.effects[0].set={active:false}; op.modifies=['item.active'];
  const act=expect=>({actor,command:'change',input:{id:1,delta:1},expect});
  const hidden={actor,query:'own',id:1,expect:{status:'ok',rows:[]}};
  const repeat=act({status:'denied',code:'GUARD',ruleId:'change'});
  const steps=[{actor,command:'create',input:{qty:2},expect:{status:'ok',id:1}},act({status:'ok',id:1}),hidden,repeat,hidden];
  c.scenarios=[{id:'end',sources:['request'],steps}];
  for(const previous of [hidden, {...hidden,actor:{...actor,id:'different'}}, {...hidden,id:2}, null]) {
    const current=structuredClone(c);
    if (previous) current.scenarios[0].steps[2]=previous;
    else {current.scenarios[0].steps.splice(2,1);current.scenarios[0].steps.unshift(hidden);}
    const dir=dirname(tempFile(t));
    let observed;
    const result=await generateCandidate({text:c.sources[0].text,dir,ask:async (_stage,_prompt,data,retry)=>{
      if (!retry) return JSON.stringify(current);
      observed=data.failure;
      const revised=structuredClone(current);
      revised.scenarios[0].steps[3].expect.code='TARGET';
      return JSON.stringify(revised);
    }});
    assert.equal(result.attempts,2);
    assert.equal(observed.expected.code,'GUARD');
    assert.equal(observed.actual.code,'TARGET');
    assert.equal(observed.unchanged,true);
    const conflict=observed.conflicts[0];
    assert.deepEqual(conflict.target,{entity:'item',id:1,queries:['own'],observations:previous===hidden ? [{step:3,query:'own',visible:false}] : []});
    assert.match(conflict.hint,/TARGET.*GUARD/);
    const raw=read(join(dir,'contract-failure-1.json'));
    assert.equal(JSON.parse(raw.previousOutput).scenarios[0].steps[3].expect.code,'GUARD');
    assert.equal(result.report.passed,true);
  }
});
