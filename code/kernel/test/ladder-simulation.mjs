import { exampleExpectations } from './expectation-simulation.mjs';
// Deliberately synthetic. Rename the interface so that an evaluator coupled to the old IDs fails.
import { readFileSync } from 'node:fs';
const read = url => JSON.parse(readFileSync(new URL(url, import.meta.url), 'utf8'));
export const levels = [...read('../ladder/board/levels.json'), read('../ladder/board/L3.json')];
const question = { source: '留言板', text: '谁能发，谁能看？', options: ['所有人', '仅自己'], reason: '方便分享。' };
const page = `<!doctype html><html lang="zh"><head><title>试用</title></head><body>
<label>正文<textarea name="body"></textarea></label><button>提交</button><section></section>
<script>
const box = document.querySelector('textarea');
async function refresh() {
  const {rows} = await aisep.query('browse');
  const list = document.querySelector('section'); list.replaceChildren();
  for (const row of rows) {
    const card = document.createElement('article'); card.dataset.aisepEntity='message';
    card.dataset.aisepId=String(row._id); card.textContent=row.body; list.append(card);
  }
}
document.querySelector('button').onclick=async()=>{await aisep.command('publish',{body:box.value});await refresh()};
refresh();
</script></body></html>`;
export function simulation(transform = value => value) {
  const calls = [];
  let index = 0;
  return { calls, async chat(turns) {
    const data = JSON.parse(turns[1].content);
    const level = levels[index];
    const stage = data.caps ? 'binding' : data.contract ? 'ui' : data.sources ? 'expectation' : 'contract';
    calls.push({ stage, data, level: level.id });
    let value;
    if (stage === 'binding') {
      value = { roles: [{a:'guest', b:'guest'}, {a:'student',b:'student',x:'outside'},
        {a:'student',b:'student',t:'teacher'}][Math.min(index, 2)], actions: { 发布:{id:'publish',input:'body'},
          ...(index === 1 && { 删除:{id:'remove',input:'id'} }), ...(index >= 2 && { 通过:{id:'approve',input:'id'} }) },
        query: {id:'browse',field:'body'}, topics: index ? [] : [question.text,question.text], button: '提交' };
      index++;
    } else if (stage === 'ui') value = page;
    else if (stage === 'expectation') value = exampleExpectations(data);
    else if (!index && !data.answer) value = { decisions: [question] };
    else {
      const spec = read(`./fixtures/board/${level.id}.json`);
      value = JSON.parse(JSON.stringify(spec).replaceAll('"post"', '"publish"').replaceAll('"feed"', '"browse"'));
    }
    const output = transform(value, stage, level.id, data);
    return { content: stage === 'ui' ? output : JSON.stringify(output), finishReason: 'stop',
      usage: { prompt_tokens: 90, completion_tokens: 10, total_tokens: 100 } };
  } };
}
