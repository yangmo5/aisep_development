import { readFileSync } from 'node:fs';

const archivedLab = new URL('../../2026-12-23-intent-ui/studio/lab-r3/requests/df5b9193-23ff-4f9e-8329-267bd29f7f20/', import.meta.url);
export const lab = {
  request: 'df5b9193-23ff-4f9e-8329-267bd29f7f20',
  contract: JSON.parse(readFileSync(new URL('snapshot/contract.json', archivedLab), 'utf8')),
  verification: JSON.parse(readFileSync(new URL('snapshot/verification.json', archivedLab), 'utf8')),
  html: readFileSync(new URL('generation/ui/index.html', archivedLab), 'utf8'),
};
export const fixedTime = '2026-01-01T00:00:00.000Z';
const actor = (role, n = 1) => ({ id: `${role}-${n}`, roles: [role] });
const command = (actor, command, input, id = 1) => ({ actor, command, input,
  expect: typeof id === 'number' ? { status: 'ok', id } : { status: 'denied', code: id, ruleId: command } });
const query = (actor, query, rows, input, id) => ({ actor, query, ...(input && { input }),
  ...(id !== undefined && { id }), expect: { status: 'ok', rows } });
const field = (id, type) => ({ id, type, required: true });
const input = id => ['input', id];
const scenario = (id, ...steps) => ({ id, steps });

function author(contract, text, scenarios) {
  const change = `r${contract.sources.length + 1}`;
  contract.sources.push({ id: change, text });
  contract.scenarios = scenarios.map(item => ({ ...item, sources: [change] }));
  return contract;
}

function independent(text, scenarios) {
  return ({ sources }) => {
    const source = sources.findLast(item => item.text === text)?.id;
    if (!source) throw new Error(`Independent acceptance never received ${text}`);
    const actors = {};
    const compact = scenarios.map(item => ({ ...item, sources: [source],
      steps: item.steps.map(({ actor: person, expect, ...step }) => {
        actors[person.id] = { roles: person.roles };
        return { ...step, actor: person.id, expect: expect.code ? { reject: expect.code }
          : step.query ? { rows: expect.rows } : { id: expect.id } };
      }),
    }));
    return { actors, scenarios: compact };
  };
}

export function labPage({ purpose = false, label = '预约用途', layout = false } = {}) {
  let page = lab.html;
  if (layout) page = page.replace('<style>', '<style>\n#bookBtn{min-height:54px}');
  if (!purpose) return page;
  return page.replace('<button type="button" id="bookBtn"',
    `<div class="field"><label for="purpose">${label}（选填）</label><input id="purpose" name="purpose" data-aisep-input="purpose"></div><button type="button" id="bookBtn"`)
    .replace('startTime:startIso,endTime:endIso}', "startTime:startIso,endTime:endIso,purpose:$('purpose').value||null}")
    .replace("'预约人'])", `'预约人','${label}'])`)
    .replace('tr.appendChild(td3);', "tr.appendChild(td3);tr.appendChild(field(mk('td',null,r.purpose||''),'purpose'));");
}

export function labEdit(text, { weakened = false } = {}) {
  const contract = structuredClone(lab.contract);
  const book = contract.commands.find(op => op.id === 'bookInstrument');
  contract.entities.find(entity => entity.id === 'booking').fields.push({ id: 'purpose', type: 'text' });
  book.input.push({ id: 'purpose', type: 'text' });
  book.effects[0].set.purpose = input('purpose');
  book.modifies.push('booking.purpose');
  // The candidate's short self-test and the fresh independent check both exercise
  // the new field. The archived cross-person check must still execute.
  if (weakened) {
    book.guard[3][1][2].push(['eq', ['row', 'booker'], ['actor.id']]);
    const overlap = contract.invariants.find(rule => rule.id === 'booking_no_overlap');
    overlap.check[1][2][2].push(['eq', ['row', 'booker'], ['row', 'booker', 1]]);
  }
  const person = actor('lab_member');
  const slot = { instrument: 1, startTime: '2026-05-01T09:00:00.000Z', endTime: '2026-05-01T10:00:00.000Z' };
  // The existing query gains a nullable projection without changing its scope.
  contract.queries[1].fields.push('purpose');
  const check = scenario('bookingPurpose', command(person, 'registerInstrument', { name: '便携测试仪' }),
    command(person, 'bookInstrument', { ...slot, purpose: '标定' }),
    command(person, 'bookInstrument', { ...slot, purpose: '同一人重复预约' }, 'GUARD'),
    query(person, 'instrumentBookings', [{ _id: 1, ...slot, booker: person.id, purpose: '标定' }], { instrument: 1 }));
  return [author(contract, text, [check]), independent(text, [check])];
}

// These two compact pages share the same real query/command client and render
// actual public rows. Neither page authorizes reads or computes saved results.
function page({ title, entity, command, query, controls, args, hasRole = true, heading = '试用记录' }) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title>
<style>main{padding:20px}label{display:block;margin:12px 0}ul{padding-left:24px}</style></head><body><main>
<h1>${title}</h1><section data-aisep-command="${command}"${hasRole ? '' : ' hidden'}>${controls}
<button type="button" id="save">保存</button><p role="status" id="result"></p></section>
<h2>${heading}</h2><ul id="rows" aria-live="polite"></ul><script>
const $ = id => document.getElementById(id);
async function list(){
  let rows = [];
  try { ({ rows } = await aisep.query(${JSON.stringify(query)})); }
  catch(error) { if (error.code !== 'ROLE') throw error; }
  $('rows').replaceChildren(...rows.map(row => {
    const item = document.createElement('li');
    item.dataset.aisepEntity = ${JSON.stringify(entity)}; item.dataset.aisepId = row._id;
    for (const [key, value] of Object.entries(row)) {
      if (key === '_id' || value === null) continue;
      const cell = document.createElement('span'); cell.dataset.aisepField = key;
      cell.textContent = String(value); item.append(cell, '　');
    }
    return item;
  }));
  $('rows').dataset.ready = 'yes';
}
$('save').onclick = async () => {
  try {
    await aisep.command(${JSON.stringify(command)}, ${args});
    await list(); $('result').textContent = '已保存';
  } catch(error) { $('result').textContent = error.code; }
};
(async () => {${hasRole ? '' : `$('save').closest('section').hidden = !(await aisep.caps()).commands.some(op => op.id === '${command}');`}
  await list();
})();
</script></main></body></html>`;
}

export const feedback = {
  title: '定向意见',
  text: '提交人填写意见正文，指定一位接收人，并标记为私密或协阅。目前所有意见都只由指定接收人读取，同角色的另一位也不能读。',
  revision: '标成协阅的意见给两位接收人看；私密意见仍然只给指定接收人，提交人也不能查看。',
  writer: 'writer-1', primary: 'reader-1', peer: 'reader-2',
  private: '仅指定接收人的处理意见', shared: '协阅范围的处理意见',
};
const submitter = actor('writer'), reader = actor('reader'), peer = actor('reader', 2);
function feedbackCase({ shared, body }) {
  return { body, category: shared ? 'review' : 'private', recipient: reader.id };
}

function feedbackProof(scoped) {
  const first = feedbackCase({ body: feedback.private });
  const second = feedbackCase({ shared: true, body: feedback.shared });
  return [scenario('directedSameRole', command(submitter, 'sendFeedback', first),
    command(submitter, 'sendFeedback', second, 2),
    query(reader, 'readFeedback', [{ _id: 1, ...first }, { _id: 2, ...second }]),
    query(peer, 'readFeedback', scoped ? [{ _id: 2, ...second }] : []),
    query(peer, 'readFeedback', [], undefined, 1),
    query(peer, 'readFeedback', scoped ? [{ _id: 2, ...second }] : [], undefined, 2))];
}

export function feedbackReplies({ initial = false, widened = false } = {}) {
  const category = { ...field('category', 'enum'), values: ['private', 'review'] };
  const fields = [field('body', 'text'), category, field('recipient', 'actor')];
  const assigned = ['eq', ['row', 'recipient'], ['actor.id']];
  const where = initial ? assigned : widened ? true : ['or', assigned, ['eq', ['row', 'category'], 'review']];
  const contract = { version: 'rdl-k/1', roles: ['writer', 'reader'], gaps: [], invariants: [],
    sources: initial ? [] : [{ id: 'r1', text: feedback.text }], entities: [{ id: 'feedback', fields }],
    commands: [{ id: 'sendFeedback', roles: ['writer'], input: fields, guard: ['gt', ['len', input('body')], 0], sources: ['r1'],
      effects: [{ op: 'insert', entity: 'feedback', set: { body: input('body'), category: input('category'), recipient: input('recipient') } }],
      modifies: ['feedback.body', 'feedback.category', 'feedback.recipient'], ensures: [] }],
    queries: [{ id: 'readFeedback', roles: ['reader'], entity: 'feedback', where, sources: [initial ? 'r1' : 'r2'],
      fields: ['_id', 'body', 'category', 'recipient'], order: [{ field: '_id', direction: 'asc' }] }],
  };
  const licensed = feedbackCase({ shared: true, body: feedback.shared });
  const example = scenario('onlyTheLicensedRow', command(submitter, 'sendFeedback', licensed),
    command(submitter, 'sendFeedback', { ...licensed, body: '' }, 'GUARD'),
    query(reader, 'readFeedback', [{ _id: 1, ...licensed }]),
    query(peer, 'readFeedback', [{ _id: 1, ...licensed }]), query(peer, 'readFeedback', [{ _id: 1, ...licensed }], undefined, 1));
  const text = initial ? feedback.text : feedback.revision;
  const checks = initial ? feedbackProof(false) : [example];
  return [{ ...author(contract, text, checks), ...(!initial && { refreshUi: true }) }, independent(text, checks), page({
    title: feedback.title, entity: 'feedback', command: 'sendFeedback', query: 'readFeedback', hasRole: false,
    heading: initial ? '定向意见记录' : '定向与协阅记录',
    controls: `<label>意见正文<input id="body" data-aisep-input="body"></label>
      <label>类别<select id="category" data-aisep-input="category"><option value="private">私密</option><option value="review">协阅</option></select></label>
      <label>接收人<select id="recipient" data-aisep-input="recipient"><option value="reader-1">接收人甲</option><option value="reader-2">接收人乙</option></select></label>`,
    args: "{ body: $('body').value, category: $('category').value, recipient: $('recipient').value }",
  })];
}

export const tool = {
  title: '压纹书签卷材', actor: 'maker-1', peer: 'maker-2',
  text: '做压纹书签备料小工具。每批填条数和每条长度（毫米），都要正整数。保存总用料毫米数，等于条数乘每条长度再加 5 毫米夹持余量。每个人只看自己保存的批次。',
  increase: '以后每批的夹持余量改成 8 毫米，已保存的批次保留实际总用料，仍然只能看自己的批次。',
  again: '再把新批次的夹持余量改成 6 毫米，原有批次数据以及只看自己的规则照旧。',
};
export function toolReplies(allowance) {
  const maker = actor('maker'), other = actor('maker', 2);
  const fields = [field('pieces', 'integer'), field('length', 'integer')];
  const total = ['add', ['mul', input('pieces'), input('length')], allowance];
  const text = { 5: tool.text, 8: tool.increase, 6: tool.again }[allowance];
  const citations = [{ id: 'r1', text: tool.text }, { id: 'r2', text: tool.increase }]
    .slice(0, { 5: 0, 8: 1, 6: 2 }[allowance]);
  const sign = `r${citations.length + 1}`;
  const contract = { version: 'rdl-k/1', roles: ['maker'], gaps: [], invariants: [], sources: citations,
    entities: [{ id: 'batch', fields: [...fields, field('total', 'integer')] }],
    commands: [{ id: 'cutBatch', roles: ['maker'], sources: [sign], input: fields,
      guard: ['and', ['gt', input('pieces'), 0], ['gt', input('length'), 0]],
      effects: [{ op: 'insert', entity: 'batch', set: { pieces: input('pieces'), length: input('length'), total } }],
      modifies: ['batch.pieces', 'batch.length', 'batch.total'], ensures: [['eq', ['row', 'total'], total]] }],
    queries: [{ id: 'myBatches', roles: ['maker'], sources: ['r1'], entity: 'batch', fields: ['_id', 'pieces', 'length', 'total'],
      where: ['eq', ['row', '_createdBy'], ['actor.id']], order: [{ field: '_id', direction: 'asc' }] }],
  };
  const batch = { pieces: 3, length: 40 };
  const check = scenario('allowanceAndIsolation', command(maker, 'cutBatch', batch),
    query(maker, 'myBatches', [{ _id: 1, ...batch, total: 120 + allowance }]),
    query(other, 'myBatches', [], undefined, 1), command(maker, 'cutBatch', { pieces: 0, length: 40 }, 'GUARD'),
    query(maker, 'myBatches', [{ _id: 1, ...batch, total: 120 + allowance }]));
  return [author(contract, text, [check]), independent(text, [check]), page({
    title: tool.title, entity: 'batch', command: 'cutBatch', query: 'myBatches', heading: '批次记录',
    controls: `<p data-aisep-rule>每批夹持余量 ${allowance} 毫米</p>
      <label>条数<input type="number" id="pieces" data-aisep-input="pieces"></label>
      <label>每条毫米数<input type="number" id="length" data-aisep-input="length"></label>`,
    args: "{ pieces: Number($('pieces').value), length: Number($('length').value) }",
  })];
}
