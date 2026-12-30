import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { generateTurn } from '../gen/pipeline.mjs';
import { createMeter } from '../gen/usage.mjs';
import { tempFile } from './database.mjs';
import { alice, example } from './example.mjs';

for (const [choice, expected] of [['high', 'high'], ['low', 'low'], [undefined, 'low']]) {
  test(`boost sends the page task choice ${choice ?? 'default'} to the model`, async t => {
    const dir = dirname(tempFile(t));
    const contract = example();
    contract.sources = [{ id:'request', text:'Track a quantity and allow the owner to read it.' }];
    contract.queries[0].fields = ['_id', 'qty'];
    contract.scenarios = [{ id:'basic', sources:['request'], steps:[
      { actor:alice, command:'create', input:{qty:2}, expect:{status:'ok',id:1} },
      { actor:alice, query:'own', expect:{status:'ok',rows:[{_id:1,qty:2}]} },
    ] }];
    const sent = [];
    const client = { model:'deepseek-flash', async chat(turns, _tools, options) {
      const data = JSON.parse(turns.at(-1).content);
      sent.push({ data, options });
      let output;
      if (data.sources) output = { actors:{ a:{roles:['member']}, v:{roles:['viewer']} }, scenarios:[{ id:'check', sources:['s1'], steps:[
        {actor:'v', command:'create', input:{qty:2}, expect:{reject:'ROLE'}},
        {actor:'a', command:'create', input:{qty:2}, expect:{id:1}},
        {actor:'a', query:'own', expect:{rows:[{_id:1,qty:2}]}},
      ] }] };
      else if (data.contract) output = '<html><head></head><body><main>Quantity</main></body></html>';
      else output = { contract, turn:{ plan:{ method:'contract', tasks:[
        {use:'verify'}, {use:'render', after:['verify'], ...(choice && {effort:choice})},
      ] } } };
      return { content:typeof output === 'string' ? output : JSON.stringify(output),
        finishReason:'stop', usage:{ total_tokens:10 } };
    } };
    const meter = createMeter(dir, client);
    const result = await generateTurn({ text:contract.sources[0].text, thinkingMode:'boost', dir,
      ask:meter.forLevel('case'), orchestration:{ inspect:async () => ({controls:[]}) } });
    assert.ok(result.page, result.pageError?.code);
    const request = sent.find(call => call.data.contract && !call.data.sources);
    assert.ok(request, 'page request reached the simulated model client');
    assert.equal(request.options.reasoningEffort, expected);
  });
}

test('an ordinary appearance-only edit sends a lightweight page request without verification', async t => {
  const dir = dirname(tempFile(t));
  const contract = example();
  const previous = { contract, extern:{}, html:'<html><head><style>button{color:red}</style></head><body><button id="action">Add</button></body></html>' };
  const sent = [];
  const client = { model:'deepseek-flash', async chat(turns, _tools, options) {
    const data = JSON.parse(turns.at(-1).content);
    sent.push({ data, options });
    const output = data.previousHtml ? previous.html.replace('color:red', 'color:blue')
      : JSON.stringify({ turn:{ plan:{ tasks:[{use:'inspectView',after:[]}] } } });
    return { content:output, finishReason:'stop', usage:{total_tokens:10} };
  } };
  const meter = createMeter(dir, client);
  const result = await generateTurn({ text:'Make the button blue.', previous, dir,
    ask:meter.forLevel('style'), orchestration:{ inspect:async () => ({controls:[]}) } });
  assert.equal(result.presentationOnly, true);
  assert.match(result.page.html, /color:blue/u);
  assert.equal(sent.length, 2);
  assert.ok(sent[1].data.previousHtml);
  assert.equal(sent[1].options.reasoningEffort, 'low');
});
