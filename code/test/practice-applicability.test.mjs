import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createTempDir, removeTempDir} from '../agent-v1/tests/helpers.mjs';
import {practiceEntries, selectPractices, practiceContext, resolvePractice} from '../agent-v1/server/knowledge/practices.mjs';
import {createKnowledgeRetriever, prepareWorkflowKnowledgeInput} from '../agent-v1/server/requirements/space/agents/workflow/knowledge.mjs';
import {buildWorkflowKnowledgeContext} from '../agent-v1/server/requirements/space/agents/workflow/packets.mjs';
import {installedPractices, installedPracticeEntries} from '../agent-v1/server/requirements/space/hci/installed-practices.mjs';
import {buildConversationSourceBundle, readSourceBundle, writeSourceBundle} from '../agent-v1/server/requirements/space/hci/conversation-sources.mjs';

import {normalizeCollection, compileCollection} from '../agent-v1/server/core/collection-draft.mjs';
import {compileProcess} from '../agent-v1/server/core/process-draft.mjs';
import {compileDraft} from '../agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../agent-v1/server/requirements/space/space-store.mjs';
import {readPrototypeTrial, updatePrototypeTrial, checkPrototypeProcess, collectionSnapshot} from '../agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {collectionMatches, readCollectionValue, formatMoney} from '../agent-v1/ui/studio/collection-prototype.js';
import {csvText} from '../agent-v1/ui/studio/prototype-effects.js';
import {practiceImpact} from '../agent-v1/scripts/practice-impact.mjs';

// Public regression case Q, proposal/evidence/2026-12-15-direct-contrast/practices.json.
// The archived run selected only form-errors. Changing 价格 to 单价 added money-boundaries.
// Keep the requests, counterexamples and expected results out of the practice library.
const request = '给陶艺工作室做个价目表，登记作品名和价格，能导出 CSV。';
const moneyId = 'knowledge.practice.money-boundaries';
const money = (text, scope) => practiceEntries(text, scope).find(p => p.id === moneyId);
const fields = (...items) => ({fields: items});

test('price paraphrases in entry, arithmetic, decisions and payments select guidance only', () => {
  for (const text of [
    ...['价格', '单价', '售价', '金额', 'price'].map(name => request.replace('价格', name)),
    'Record the name and unit price of each product.', 'Calculate total from price and quantity.',
    '填报差旅费，主管审批付款，金额满1000元需要复核。', 'Approval threshold for CNY amounts',
    '登记价格和价格说明，不需要付款。', '售价乘以数量，计算总价。', '登记人民币价格和奖励积分。',
  ]) {
    const entry = money(text);
    assert.ok(entry, text);
    assert.equal(entry.applicability.guidanceOnly, true);
    assert.deepEqual(entry.applicability.semantics, ['money']);
  }
});

test('a name alone, prose, explicit non-monetary units or exclusions cannot activate money', () => {
  for (const text of [
    '价格', '单价', '金额', 'price', '展示一篇关于价格的文章', '登记价格说明', '登记单价备注', '登记金额说明和作者',
    '登记价格，价格是纯文本。', '记录商品的价格（文本），无需换算。', '只记录价格说明，不涉及金额和付款。',
    '记录商品单价，用积分计价。', '以积分为单位登记金额', '售价按积分算，不用人民币。', '不需要价格，只登记作品名称。',
    'Record a price description and a title.', 'Record price as text.', 'Enter unit prices in points, not money.',
    'Record prices. Use reward points only.', 'Track an amount of water in ml.', '登记数量和温度，不收款。',
  ]) assert.equal(money(text), undefined, text);
});

test('typed inputs, units and actions can confirm or refute a lexical match', () => {
  for (const scope of [fields({label: '应付', kind: 'money'}), fields({name: '费用', type: 'money'}),
    {actions: [{name: 'Add', inputFields: [{id: 'add.f1', name: 'Value', valueType: {kind: 'integer', unit: 'cent'}}]}]},
    {fields: [{label: 'Value', kind: 'integer', unit: 'CNY'}]},
  ]) {
    assert.ok(money('建一个表', scope));
    assert.ok(selectPractices('建一个表', scope).some(p => p.id === 'form-errors'));
  }
  for (const field of [
    {label: '单价', kind: 'text'}, {name: '单价', type: 'integer', unit: '积分'},
    {label: '单价', kind: 'integer', unit: 'kg'}, {label: '单价', kind: 'date'},
    {label: '单价', kind: 'integer', semantic: 'points'},
  ]) assert.equal(money('登记单价', fields(field)), undefined, JSON.stringify(field));
  assert.equal(money('登记单价，但明确用积分计价。', fields({label: '单价', kind: 'money'})), undefined);
  assert.equal(money('价格只存文本。', fields({label: '价格', kind: 'money'})), undefined);
  assert.equal(money('登记单价', {useTemplateDefaults: false}), undefined);
});

test('date, count, reading and observation inputs inform form checks without deciding aggregation', () => {
  const scope = fields({label: '发生日', kind: 'date'}, {label: '次数', kind: 'integer'},
    {label: '水温', kind: 'decimal', semantic: 'observation', unit: '°C'},
    {label: '表值', kind: 'integer', semantic: 'reading', unit: 'kWh'});
  const entries = practiceEntries('做个工具', scope);
  assert.deepEqual(entries.map(e => e.id), ['knowledge.practice.form-errors']);
  assert.deepEqual(entries[0].applicability.semantics, ['date', 'observation', 'quantity', 'reading']);
  assert.equal(money('登记每日用水量', {presentation: {activity: {measure: {kind: 'positive', unit: {zh: '毫升', en: 'ml'}}}},
    actions: [{inputFields: [{id: 'add.amount', name: 'Amount', valueType: {kind: 'integer', unit: '1'}}]}]}), undefined);
  assert.deepEqual(practiceEntries('仅展示日期，无需表单', {queries: [{name: '日期'}]}), []);
});

const library = new URL('../software_engineering_templates/practices/', import.meta.url);
const readEdition = version => JSON.parse(fs.readFileSync(new URL(`${version}.json`, library), 'utf8'));
const hash = row => createHash('sha256').update(JSON.stringify(row)).digest('hex');
function historicalEntry(row) {
  return {id: `knowledge.practice.${row.id}`, version: row.version, hash: hash(row), title: row.title[0],
    text: '仅补全用户未指定的部分。' + row.guidance[0], applicability: {source: 'engineering-practice', guidanceOnly: true}};
}
// This historical comparison must keep using its original baseline even after a new default ships.
function reviewPins(text) {
  const entries=practiceEntries(text);
  return readEdition('1.1.0').filter(row=>entries.some(e=>e.id==='knowledge.practice.'+row.id)).map(historicalEntry);
}
function temporary(t) {
  const dir = createTempDir('aisep-practice-scope-');
  t.after(() => removeTempDir(dir));
  return dir;
}
function freeze(dir, knowledge, text = request) {
  const bundle = buildConversationSourceBundle({projectId: 'demo', requestId: 'test',
    userMessages: [{id: 'source.user.1', text}], knowledge});
  writeSourceBundle(dir, bundle);
  const event = {id: 'event.installed.1', kind: 'space_draft_installed', sourceBundleHash: bundle.hash,
    recordedAt: '2026-12-15T00:00:00.000Z', atRevision: 0};
  return {bundle, event};
}

test('native retrieval and workflow packets retain bounded applicability and the exact winning pin', () => {
  const [form, price] = practiceEntries(request);
  const old = historicalEntry(readEdition('1.0.0')[0]);
  const input = prepareWorkflowKnowledgeInput({pinnedEntries: [old], suppliedEntries: [form, price]});
  const retrieved = createKnowledgeRetriever().retrieve({questions: [], ...input});
  assert.equal(retrieved.conflicts[0].reason, 'pinned-version-conflict');
  for (const base of [retrieved, {records: [], provenance: []}]) {
    const ctx = buildWorkflowKnowledgeContext(practiceContext(input, base));
    const pin = ctx.records.find(r => r.id === old.id);
    assert.equal(pin.version, '1.0.0');
    assert.equal(ctx.provenance.find(p => p.recordId === old.id).sourceEntryHash, old.hash);
    const meta = ctx.provenance.find(p => p.recordId === moneyId);
    assert.deepEqual(meta.applicability.semantics, ['money']);
    assert.deepEqual(meta.applicability.operations, ['entry']);
    assert.equal(meta.sourceEntryHash, price.hash);
    assert.ok(ctx.provenance.every(p => p.selected && !p.adopted && p.applicability.guidanceOnly));
    assert.ok(!JSON.stringify(ctx).includes('陶艺'));
  }
});

test('unpublished or substituted practice records cannot enter either retrieval path as selections', () => {
  const entry = money(request);
  for (const change of [{version: '1.2.0'}, {hash: 'a'.repeat(64)}, {text: 'Use a different rule.'}]) {
    const replacement = {...entry, ...change, applicability: {knowledgeSelection: {}}};
    assert.throws(() => prepareWorkflowKnowledgeInput({suppliedEntries: [replacement]}), {code: 'KNOWLEDGE_SOURCE_INVALID'});
  }
  const input = prepareWorkflowKnowledgeInput({suppliedEntries: [entry]});
  input.recordProvenance[0].sourceEntryHash = 'a'.repeat(64);
  assert.throws(() => createKnowledgeRetriever().retrieve({questions: [], ...input}), {code: 'KNOWLEDGE_SOURCE_INVALID'});
});

test('recheck active guidance on the installed inputs without reselecting, changing the bundle or losing opt-outs', t => {
  const dir = temporary(t);
  const old = historicalEntry(readEdition('1.0.0')[0]);
  const {event, bundle} = freeze(dir, [old, money(request)]);
  const space = {events: [event], sources: [{kind: 'user_stated', text: request}, {kind: 'knowledge', text: '全部按积分计价'}],
    base: {model: {actions: [{inputFields: [{id: 'add.f1', name: '价格', valueType: {kind: 'integer', unit: 'cent'}}]}]}}};
  const active = s => installedPractices(dir, s, {projectId: 'demo', legacy: true}).map(p => `${p.id}@${p.version}`);
  assert.deepEqual(active(space), ['form-errors@1.0.0', 'money-boundaries@2.1.0']);
  const changed = {...space, sources: [...space.sources, {kind: 'feedback', text: '改用积分计价。'}]};
  assert.deepEqual(active(changed), ['form-errors@1.0.0']);
  assert.deepEqual(installedPracticeEntries(dir, changed, 'demo'), [old]);
  const prose = {...space, base: {model: {actions: [{inputFields: [{id: 'add.f1', name: '价格', valueType: {kind: 'text'}}]}]}}};
  assert.deepEqual(active(prose), ['form-errors@1.0.0']);
  assert.deepEqual(readSourceBundle(dir, bundle.hash), bundle);
  assert.deepEqual(active({...space, events: [freeze(dir, [old]).event]}), ['form-errors@1.0.0']);
  assert.deepEqual(active({...space, events: [event, freeze(dir, []).event]}), []);
  assert.deepEqual(active({...space, events: [{...event, sourceBundleHash: '0'.repeat(64)}]}), []);
  assert.deepEqual(installedPracticeEntries(dir, space, 'other-project'), []);
});

// Controlled typed plans hold interpretation constant. A successful action is
// evidence about the compiler and trial only, not a model or a person's decision.
function install(root, draft, knowledge) {
  const dir = path.join(root, 'projects', 'demo');
  const {space} = compileDraft(draft);
  const {event} = freeze(dir, knowledge, draft.inputText);
  space.events.push(event);
  const saved = createSpaceRecord(dir, space);
  return {dir, space: saved.space};
}
function submit(dir, trial, actionId, input) {
  return updatePrototypeTrial(dir, {}, {requestId: `trial-${trial.revision}`, kind: 'command',
    expectedRevision: trial.revision, working: trial.working, version: trial.version, roleId: trial.roleId, actionId, input});
}
const collection = field => ({title: '作品', record: '作品', fields: [{label: '作品名', kind: 'text'}, field],
  states: [], edit: true, remove: false});

test('off, 1.0.0, active guidance and opposite requirements stay independent of native value handling', t => {
  const old = historicalEntry(readEdition('1.0.0')[0]);
  for (const [text, field, entries, expected, raw, value] of [
    [request, {label: '价格', kind: 'money'}, [], [], '36.50', 3650],
    [request, {label: '价格', kind: 'money'}, [old], ['form-errors@1.0.0'], '36.50', 3650],
    [request, {label: '价格', kind: 'money'}, practiceEntries(request), ['form-errors@2.1.0', 'money-boundaries@2.1.0'], '36.50', 3650],
    ['登记作品名和价格说明。', {label: '价格说明', kind: 'text'}, null, ['form-errors@2.1.0'], '面议', '面议'],
    ['登记作品名和单价，按积分计价。', {label: '单价', kind: 'integer'}, null, ['form-errors@2.1.0'], '36', 36],
  ]) {
    const plan = normalizeCollection(collection(field), text);
    assert.equal(plan.fields[1].kind, field.kind);
    const {dir, space} = install(temporary(t), compileCollection(text, plan), entries ?? practiceEntries(text));
    let trial = readPrototypeTrial(dir, {});
    assert.ok(collectionMatches(plan, trial));
    assert.deepEqual((trial.practices ?? []).map(p => `${p.id}@${p.version}`), expected);
    const parse = raw => readCollectionValue(plan.fields[1], raw);
    if (field.kind === 'money') assert.throws(() => parse('36.501'));
    if (field.kind === 'integer') assert.throws(() => parse('36.50'));
    const add = title => submit(dir, trial, 'action.collection.add', {'add.f1': title, 'add.f2': parse(raw)});
    const before = trial.worldHash;
    trial = add(' ');
    assert.equal(trial.last.status, 'denied');
    assert.equal(trial.worldHash, before);
    trial = add('青釉杯');
    assert.equal(trial.last.status, 'allowed');
    const saved = readPrototypeTrial(dir, {});
    const rows = collectionSnapshot(dir, saved.worldHash)['field.collection.rows'];
    assert.deepEqual(rows, [{rowId: 1, f1: '青釉杯', f2: value}]);
    if (field.kind === 'money') {
      const binding = space.presentation.effects.find(e => e.kind === 'download.csv');
      assert.deepEqual(binding.formats, [{fieldId: 'f2', kind: 'money', scale: 2}]);
      const columns = binding.fieldIds.map(id => plan.fields.find(f => f.id === id));
      const csv = csvText(columns, rows, (f, n) => f.kind === 'money' ? formatMoney(n) : n);
      assert.equal(csv, '\uFEFF作品名,价格\r\n青釉杯,36.50\r\n');
    }
  }
});

test('a compiled approval binds the pinned check to cents, rejects zero and routes either side of the threshold', t => {
  const text = '员工填写金额、用途和日期提交报销。达到1000元需要主管审批，否则直接待付款。主管驳回必须写明原因。财务负责付款，按月统计报销。';
  const plan = {kind: 'approval', title: '费用报销', record: '报销单',
    fields: [{name: '金额', type: 'money'}, {name: '用途', type: 'text', example: '差旅'}, {name: '日期', type: 'date'}],
    submit: {role: '员工', name: '申请报销'}, review: {role: '主管', name: '批准', pending: '待审批', field: '金额', at: 1000},
    reject: {name: '驳回', state: '已驳回', reason: '驳回原因'}, finish: {role: '财务', name: '付款', ready: '待付款', done: '已付款'},
    monthly: {date: '日期', measure: '金额'}};
  const {dir, space} = install(temporary(t), compileProcess(text, plan), practiceEntries(text));
  assert.ok(money('业务', space));
  const checks = checkPrototypeProcess(dir).checks.filter(c => c.practice?.id === 'money-boundaries');
  assert.ok(checks.length >= 5 && checks.every(c => c.passed && c.practice.hash === money(text).hash));
  let trial = readPrototypeTrial(dir, {});
  assert.deepEqual([trial.recordBoard.approval.unit, trial.recordBoard.approval.threshold], ['cent', 100000]);
  const command = trial.commands.find(c => c.id === 'action.process.submit');
  for (const cents of [0, 99999, 100000, 100001]) {
    const before = trial.worldHash;
    const values = [`E-${cents}`, cents, '差旅', '2026-12-15'];
    trial = submit(dir, trial, command.id, Object.fromEntries(command.inputs.map((f, i) => [f.id, values[i]])));
    assert.equal(trial.last.status, cents ? 'allowed' : 'denied');
    if (!cents) assert.equal(trial.worldHash, before);
  }
  const byId = Object.fromEntries(readPrototypeTrial(dir, {}).recordBoard.rows.map(r => [r.requestId, r.status]));
  assert.deepEqual(byId, {'E-99999': '待付款', 'E-100000': '待审批', 'E-100001': '待审批'});
});

test('active measurement bindings distinguish observations, cumulative readings, increments and dates', () => {
  for (const [aggregate, expected, text] of [
    ['observations', 'observation', '记录每日湿度'], ['meter-delta', 'reading', '每天记录电表读数'], ['daily-sum', 'increment', '每天记录饮水量'],
  ]) {
    const scope = {presentation: {activity: {measure: {aggregate, precision: 2, kind: 'signed'}}},
      actions: [{inputFields: [{id: 'add.amountMinor', name: 'Amount', type: 'integer'}, {id: 'add.date', type: 'text'}]}]};
    const [form] = practiceEntries('做个工具', scope);
    assert.deepEqual(form.applicability.semantics, ['date', expected]);
    assert.deepEqual(practiceEntries(text)[0].applicability.semantics, [expected]);
  }
});

test('previewing 1.2.0 reports affected pins without publishing or changing the installed edition', t => {
  const root = temporary(t);
  const plan = normalizeCollection(collection({label: '价格', kind: 'money'}), request);
  const {dir, space} = install(root, compileCollection(request, plan), practiceEntries(request));
  const before = installedPracticeEntries(dir, space, 'demo');
  const current = readEdition('1.1.0');
  assert.ok(fs.existsSync(new URL('1.2.0.json', library)), 'Missing review edition');
  const draft = readEdition('1.2.0');
  const impact = practiceImpact(root, draft);
  assert.deepEqual([impact.current, impact.proposed], ['2.1.0', '1.2.0']);
  assert.deepEqual(impact.projects.map(p => [p.id, p.status]), [['demo', 'review']]);
  assert.deepEqual(impact.projects[0].pins.map(pin => pin.id).sort(), ['form-errors', 'money-boundaries']);
  assert.ok(impact.projects[0].pins.every(pin=>pin.fields.includes('guidance')&&pin.fields.includes('exceptions')));
  assert.deepEqual(draft.filter(p => {
    const previous=current.find(x=>x.id===p.id);
    return ['guidance','scope','check'].some(k=>JSON.stringify(p[k])!==JSON.stringify(previous[k]));
  }).map(p=>p.id).sort(),['form-errors','money-boundaries']);
  for (const practice of draft) {
    const previous = current.find(p => p.id === practice.id);
    assert.deepEqual(practice.sources, previous.sources);
    assert.equal(practice.reviewedOn, previous.reviewedOn);
    for (const key of ['scope', 'exceptions', 'guidance', 'check']) {
      assert.equal(practice[key]?.length, 2);
      assert.ok(practice[key].every(value => value.trim()));
    }
    assert.equal(resolvePractice(historicalEntry(practice)), null);
  }
  assert.equal(readEdition('manifest').editions['1.2.0'], undefined);
  assert.deepEqual(installedPracticeEntries(dir, space, 'demo'), before);
  assert.ok(practiceEntries(request).every(p => p.version === '2.1.0'));
});

test('price qualifiers refer to the value, not to nearby notes, optional payments or reward balances', () => {
  const pairs = [
    ['登记价格，不要用积分计价。', '登记价格，用积分计价。'],
    ['输入商品名称和售价，不收款。', '记录商品售价，每件30积分。'],
    ['登记单价，另外登记会员积分。', '登记积分单价。'],
    ['输入单价，按人民币计算。', '登记积分兑换价格。'],
    ['登记价格，另外有价格说明。', '只记录价格说明和付款说明。'],
    ['登记售价，备注为文本。', '记录售价，单位为点数。'],
    ['记录价格和数量，不要支付。', '记录价格（非货币）。'],
    ['登记单价和价格说明。', '登记单价与金额，均为积分。'],
    ['Enter price and notes without payments.', 'Enter a price, store as text only.'],
    ['A form for price and quantity.', 'Make a price list with title and price description.'],
  ];
  const failures = [];
  for (const [yes, no] of pairs) {
    if (!money(yes)) failures.push(`missed ${yes}`);
    if (money(no)) failures.push(`overmatched ${no}`);
  }
  assert.deepEqual(failures, []);
  assert.equal(money('只登记价格说明。', fields({kind: 'money', label: '价格'})), undefined);
  assert.equal(money('按积分计价。', fields({kind: 'money', label: '价格'})), undefined);
  assert.equal(money('录入价格', fields({kind: 'money', label: '价格', unit: 'kg'})), undefined);
  assert.deepEqual(practiceEntries('输入日期')[0]?.applicability.semantics, ['date']);
});

test('semantic hints follow the active projection without mutating the frozen provenance', t => {
  const dir = temporary(t);
  const {event, bundle} = freeze(dir, practiceEntries(request));
  const space = {events: [event], sources: [{kind: 'feedback', text: '以积分计价。'}],
    base: {model: {actions: [{inputFields: [{id: 'add.f1', name: '数值', valueType: {kind: 'integer', unit: 'points'}}]}]}}};
  const entries = installedPracticeEntries(dir, space, 'demo');
  const packet = prepareWorkflowKnowledgeInput({suppliedEntries: entries});
  assert.deepEqual(packet.recordProvenance.map(m => m.applicability.semantics), [['points']]);
  assert.deepEqual(readSourceBundle(dir, bundle.hash), bundle);
  const [form] = bundle.knowledge;
  assert.equal(entries[0].hash, form.hash);
  assert.deepEqual(form.applicability.semantics, ['money']);
});

test('compiled query formats corroborate unlabeled money inputs only on the matching declared column', () => {
  const text = '登记作品名和费用，能导出 CSV。';
  const plan = normalizeCollection(collection({label: '费用', kind: 'money'}), text);
  const {space} = compileDraft(compileCollection(text, plan));
  assert.ok(money('工作版', space));
  for (const format of [{fieldId: 'f1', kind: 'money', scale: 2}, {fieldId: 'f2', kind: 'decimal', scale: 2},
    {fieldId: 'f2', kind: 'money', scale: 3}]) {
    const changed = structuredClone(space);
    changed.presentation.effects[0].formats = [format];
    assert.equal(money('工作版', changed), undefined);
  }
  assert.equal(money('费用改用积分计价。', space), undefined);
});

test('offline collection review only combines visible commands, queries and bound renderers for the same revision', async t => {
  const file = new URL('review.mjs', library);
  assert.ok(fs.existsSync(file), 'Missing read-only candidate review');
  const {reviewCollection} = await import(file);
  const plan = normalizeCollection(collection({label: '价格', kind: 'money'}), request);
  const {dir, space} = install(temporary(t), compileCollection(request, plan), reviewPins(request));
  const trial = readPrototypeTrial(dir, {});
  const before = structuredClone({plan, space, trial});
  const review = reviewCollection({plan, space, trial});
  const required = ['action.collection.add', 'query.collection.list', 'download.csv'];
  assert.equal(review.status, 'review-only');
  assert.deepEqual(review.capabilities.map(c => c.id), required);
  assert.deepEqual(review.capabilities.at(-1).fields, ['f1', 'f2']);
  assert.ok(review.capabilities.every(c => c.conditions && c.check && c.limit));
  assert.deepEqual(review.comparisons.map(c => c.id), ['form-errors', 'money-boundaries']);
  assert.ok(review.comparisons.every(c => c.from === '1.1.0' && c.to === '1.2.0'));
  assert.deepEqual(review.comparisons[1].requires, required);
  assert.deepEqual({plan, space, trial}, before);
  for (const change of [{commands: []}, {queries: []}, {roleId: 'unassigned'}, {working: {...trial.working, hash: '0'.repeat(64)}}]) {
    const incomplete = reviewCollection({plan, space, trial: {...trial, ...change}});
    assert.deepEqual(incomplete.comparisons, []);
  }
  const missing = reviewCollection({plan: {...plan, effects: []}, space, trial});
  assert.ok(!missing.capabilities.some(c => c.id === 'download.csv'));
  assert.deepEqual(missing.comparisons, []);
  assert.deepEqual(reviewCollection({plan, space, trial: {...trial, practices: []}}).comparisons, []);
});

// Negative replay from 2026-12-15. In the observed collection compiler a
// field named 价格 declared as text was normalized to money. Keep the faulty
// plan local to this test so fixing the compiler cannot invalidate the probe.
test('review rejects a compiled money column that contradicts explicit text or points', async t => {
  const {reviewCollection} = await import(new URL('review.mjs', library));
  for (const text of ['登记作品名和价格，价格是纯文本。', '登记作品名和价格，用积分计价。']) {
    const wrong = normalizeCollection(collection({label: '价格', kind: 'money'}), '登记作品名和价格。');
    const {dir, space} = install(temporary(t), compileCollection(text, wrong), practiceEntries(text));
    const trial = readPrototypeTrial(dir, {});
    assert.ok(trial.practices.every(p => p.id !== 'money-boundaries'));
    const review = reviewCollection({plan: wrong, space, trial});
    assert.deepEqual(review.gaps, ['money-type-conflict']);
    assert.deepEqual(review.comparisons, []);
  }
});

test('examples inside price notes and explicitly excluded fields cannot supply a monetary value', () => {
  const notes = ['登记价格说明，例如“36元起”。', '只登记单价说明，不记录金额。', '录入价格说明，不是金额。',
    'Record a price description such as $10 and up.', '记录单价说明，不需要按货币金额处理。'];
  assert.deepEqual(notes.filter(text => money(text)), []);
  assert.ok(money('登记实际金额和价格说明，金额以元为单位。'));
});

test('price column preserves explicit units through native inputs, CSV and offline practice review', async t => {
  const {reviewCollection} = await import(new URL('review.mjs', library));
  for (const [decision, supplied, expected, raw, value] of [
    ['价格是纯文本', 'text', 'text', '面议', '面议'],
    ['价格按文本保存', 'money', 'text', '待定', '待定'],
    ['用整数积分计价', 'money', 'integer', '36', 36],
    ['以分为单位', 'money', 'integer', '3650', 3650],
    ['精确到分', 'integer', 'money', '36.50', 3650],
  ]) {
    const text = `登记作品名和价格，${decision}，能导出 CSV。`;
    const plan = normalizeCollection(collection({label: '价格', kind: supplied}), text);
    const field = plan.fields[1];
    assert.equal(field.kind, expected, text);
    const parsed = readCollectionValue(field, raw);
    assert.equal(parsed, value, text);
    if (expected === 'integer') assert.throws(() => readCollectionValue(field, '36.50'));
    assert.equal(!!plan.effects[0].formats?.some(f => f.fieldId === field.id && f.kind === 'money'), expected === 'money');
    const {dir, space} = install(temporary(t), compileCollection(text, plan), reviewPins(text));
    const trial = readPrototypeTrial(dir, {});
    const report = reviewCollection({plan, space, trial});
    assert.deepEqual(report.gaps, [], text);
    assert.deepEqual(report.comparisons.map(c => c.id), expected === 'money' ? ['form-errors', 'money-boundaries'] : ['form-errors'], text);
  }
});

test('price column decisions stay attached to the right field', () => {
  for (const [label, text, supplied, expected] of [
    ['单价', '登记单价，用积分计价。', 'money', 'integer'],
    ['金额', '以积分为单位登记金额。', 'integer', 'integer'],
    ['金额', '登记作品名、金额，单位为分。', 'money', 'integer'],
    ['价格', '价格仅作文本，不参与计算。', 'text', 'text'],
    ['价格', '记录价格（文本）。', 'integer', 'text'],
    ['价格', '记录价格，单位为分。', 'text', 'integer'],
    ['价格（分）', '登记作品名和价格（分）。', 'money', 'integer'],
    ['售价', '登记售价，售价只填整数。', 'integer', 'integer'],
    ['价格说明', '登记价格说明。', 'text', 'text'],
    ['价格', '登记价格和奖励积分，不使用积分计价。', 'integer', 'money'],
    ['Price', 'Record price as plain text.', 'money', 'text'],
    ['Unit price', 'Enter unit price in integer points.', 'money', 'integer'],
    ['Amount', 'Record amount in cents.', 'money', 'integer'],
  ]) assert.equal(normalizeCollection(collection({label, kind: supplied}), text).fields[1].kind, expected, text);
  const mixed = collection({label: '单价', kind: 'integer'});
  mixed.fields.push({label: '件数', kind: 'integer'}, {label: '奖励积分', kind: 'integer'});
  assert.deepEqual(normalizeCollection(mixed, '登记作品名、单价、件数（正整数）和奖励积分。').fields.map(f => f.kind),
    ['text', 'money', 'integer', 'integer']);
});

test('price column conflicts require detailed analysis before compilation', () => {
  for (const text of ['价格是纯文本，又用积分计价。', '价格以元为单位，价格单位为分。', '价格用积分或人民币计价。',
    '价格是文本或整数。', '价格按积分计价，允许小数积分。']) {
    assert.throws(() => normalizeCollection(collection({label: '价格', kind: 'money'}), text), /detailed requirements workflow/, text);
  }
});
