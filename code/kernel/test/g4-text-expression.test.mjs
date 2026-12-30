import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compileExpression } from '../runtime/expression.mjs';
import { validateContract } from '../runtime/contract.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { exportApplication } from '../export/index.mjs';
import { constraintCondition } from '../../shared/studio/kernel-understanding.js';

const scratch = tmpdir();
const person = { id:'a', roles:['member'] };
const blankGuard = ['gt',['len',['trim',['input','text']]],0];
function contract(guard = blankGuard, required = true) {
  const rule = { roles:['member'], sources:['request'] };
  return {
    version:'rdl-k/1', roles:['member'], sources:[{ id:'request', text:'Keep a text record.' }],
    entities:[{ id:'entry', fields:[{ id:'text', type:'text', required:true }] }],
    commands:[{ ...rule, id:'save', input:[{ id:'text', type:'text', required }], guard,
      effects:[{ op:'insert', entity:'entry', set:{ text:['input','text'] } }], modifies:['entry.text'], ensures:[] }],
    queries:[{ ...rule, id:'list', entity:'entry', input:[], where:true, fields:['_id','text'],
      order:[{ field:'_id', direction:'asc' }] }],
    invariants:[], scenarios:[], gaps:[],
  };
}

test('trim is an explicit Unicode whitespace expression with strict string typing', () => {
  const scope = { entities:[], roles:['member'], input:[{id:'text',type:'text'}] };
  const trim = compileExpression(['trim',['input','text']], scope, 'string');
  assert.equal(trim.read({ input:{ text:'\u00a0\u0085\u2003  内容  \u3000\ufeff' } }), '内容');
  assert.equal(trim.read({ input:{ text:'\t\n\r\u00a0\u2003' } }), '');
  assert.equal(trim.read({ input:{ text:'  a b  ' } }), 'a b');
  assert.equal(trim.read({ input:{ text:'\u200bword\u200b' } }), '\u200bword\u200b');
  for (const text of [null, undefined, 1, true]) assert.throws(() => trim.read({ input:{text} }), {code:'EXPRESSION'});
  assert.throws(() => trim.read({ input:{} }), {code:'EXPRESSION'});
  for (const ast of [['trim'], ['trim','a','b'], ['trim',123], ['trim',null]]) {
    assert.throws(() => compileExpression(ast, scope), {code:'EXPRESSION'});
  }
});

test('guard rejects empty Unicode whitespace without writing, preserving valid original text', () => {
  validateContract(contract());
  using kernel = openKernel(contract());
  for (const text of ['', '   ', '\u00a0\u2003\u0085']) {
    assert.equal(kernel.command('save', person, {text}).code, 'GUARD');
    assert.deepEqual(kernel.query('list', person).rows, []);
  }
  for (const input of [{}, {text:null}]) assert.equal(kernel.command('save', person, input).code, 'TYPE');
  assert.equal(kernel.command('save', person, {text:'  合法内容  '}).status, 'ok');
  assert.equal(kernel.query('list', person).rows[0].text, '  合法内容  ');
});

test('an optional missing value can be handled explicitly, while the legacy whitespace policy stays unchanged', () => {
  const optional = ['if',['eq',['input','text'],null],false,blankGuard];
  using safe = openKernel(contract(optional, false));
  assert.equal(safe.command('save',person,{}).code,'GUARD');
  assert.equal(safe.command('save',person,{text:null}).code,'GUARD');
  using legacy = openKernel(contract(['gt',['len',['input','text']],0]));
  assert.equal(legacy.command('save',person,{text:'   '}).status,'ok');
  assert.equal(legacy.query('list',person).rows[0].text,'   ');
});

test('exported runtime and human-readable specifications understand trim', async () => {
  const c = contract();
  const spec = {number:1, contract:c, extern:{}, html:'<!doctype html><html><body></body></html>'};
  const condition = constraintCondition({check:['gt',['len',['trim','  ok  ']],0]}, spec, true);
  assert.match(condition, /首尾|两端/u);
  mkdirSync(scratch,{recursive:true});
  const dir = mkdtempSync(join(scratch,'export-'));
  try {
    const target = join(dir,'application');
    exportApplication(spec,target);
    const {openKernel:openExported} = await import(pathToFileURL(join(target,'runtime','runtime.mjs')));
    using exported = openExported(c);
    assert.equal(exported.command('save',person,{text:'\u3000'}).code,'GUARD');
    assert.equal(exported.command('save',person,{text:' x '}).status,'ok');
    assert.equal(exported.query('list',person).rows[0].text,' x ');
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
