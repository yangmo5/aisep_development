import { readFileSync } from 'node:fs';
import { exampleExpectations } from './expectation-simulation.mjs';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
// Reuse unrelated API names to exercise binding instead of matching words in the utterance.
export function simulate(suite, mutate) {
  const repair = suite === 'repair';
  const binding = repair ? {
    roles: { a: 'employee', b: 'employee', p: 'repairer', q: 'repairer' },
    entities: { 工单: 'ticket' },
    actions: { 报修: { id: 'report', inputs: { 标题: 'title' } }, 结单: { id: 'close', inputs: {} } },
    queries: [{ id: 'tickets', fields: { 标题: 'title' } }],
  } : {
    roles: { a: 'reader', b: 'reader' }, entities: { 报名记录: 'loan' },
    actions: { 报名: { id: 'borrow', inputs: { 姓名: 'title' } } },
    queries: [{ id: 'loans', fields: { 姓名: 'title' } }],
  };
  function reply(data) {
    if (data.sources) return JSON.stringify(exampleExpectations(data));
    if (data.caps) return JSON.stringify({ ...binding, button: '提交', ambiguous: [] });
    if (data.contract) return '<html><head></head><body></body></html>';
    const spec = read(new URL(repair ? './fixtures/repair/contract.json' : '../gen/library.json', import.meta.url));
    spec.sources[0].text = data.text;
    spec.scenarios[0].steps = spec.scenarios[0].steps.slice(0, 1);
    if (repair && data.previous) spec.queries[0].where = ['or', spec.queries[0].where[1], ['actor.hasRole', 'repairer']];
    if (!repair) {
      spec.queries[0].where = true;
      spec.commands[0].guard = ['lt', ['count', 'loan', true], data.previous ? 3 : 2];
    }
    mutate?.(spec, data);
    return JSON.stringify(spec);
  }
  const calls = [];
  return { calls, async chat(turns) {
    const data = JSON.parse(turns[1].content);
    calls.push(data);
    return { content: reply(data), finishReason: 'stop', usage: { prompt_tokens: 60, completion_tokens: 10, total_tokens: 70 } };
  } };
}
