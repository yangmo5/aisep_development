import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { createKernelTrial } from '../../../code/agent-v1/server/core/kernel-trial.mjs';
import { startTrial } from '../../../code/kernel/gen/change.mjs';
import { verifyExpectations } from '../../../code/kernel/gen/expectation.mjs';
import { validValue } from '../../../code/kernel/runtime/contract.mjs';
import { openKernel } from '../../../code/kernel/runtime/runtime.mjs';
import { trialPeople, trialScope } from '../../../code/studio-prototype/src/trial-people.mjs';

const inspectionText = '检测员以本人身份登记，负责人从已登记的检测员中给每张检品单选定一人。只有选中的人能查看并签收这张单。';
const wateringText = '同一温室的值班员共用一份浇水记录，任何值班员能补记和查看，访客不能查看。';
const practiceText = '我自己记练琴分钟数，只能查看和修改我自己的记录。';

const owner = ['eq', ['row', '_createdBy'], ['actor.id']];
const assigned = ['eq', ['row', 'assignee'], ['actor.id']];
const rows = values => ({ status:'ok', rows:values });
const written = id => ({ status:'ok', id });
const denied = (ruleId, code) => ({ status:'denied', code, ruleId });
const field = (id, type) => ({ id, type, required:true });
const cite = { sources:['s1'] };

function contract(text, roles, entities, commands, queries) {
  return {
    version:'rdl-k/1', roles, entities, commands, queries,
    sources:[{ id:'s1', text }], scenarios:[], invariants:[], gaps:[],
  };
}

function insert(id, role, entity, input, set, guard = true) {
  return {
    id, roles:[role], ...cite, input, guard, ensures:[],
    effects:[{ op:'insert', entity, set }], modifies:Object.keys(set).map(key => `${entity}.${key}`),
  };
}

function update(id, role, entity, fieldId, type, guard, value) {
  const input = [field('recordId', 'integer')];
  if (type) input.push(field(fieldId, type));
  return {
    id, roles:[role], ...cite, input, guard, ensures:[], target:{ entity, by:'recordId' },
    effects:[{ op:'update', entity, set:{ [fieldId]:value } }], modifies:[`${entity}.${fieldId}`],
  };
}

function query(id, role, entity, fields, where = true) {
  return { id, roles:[role], entity, fields, where, ...cite, order:[{ field:'_id', direction:'asc' }] };
}

const inspection = contract(inspectionText, ['dispatcher', 'inspector'], [
  { id:'roster', fields:[field('person', 'actor')] },
  { id:'inspection', fields:[field('label', 'text'), field('assignee', 'actor'), field('signed', 'boolean')] },
], [
  insert('enrol', 'inspector', 'roster', [], { person:['actor.id'] },
    ['not', ['exists', 'roster', ['eq', ['row', 'person'], ['actor.id']]]]),
  insert('issue', 'dispatcher', 'inspection', [field('label', 'text'), field('assignee', 'actor')],
    { label:['input', 'label'], assignee:['input', 'assignee'], signed:false },
    ['exists', 'roster', ['eq', ['row', 'person'], ['input', 'assignee']]]),
  update('sign', 'inspector', 'inspection', 'signed', undefined, ['and', assigned, ['not', ['row', 'signed']]], true),
], [
  query('eligiblePeople', 'dispatcher', 'roster', ['_id', 'person']),
  query('assignedInspections', 'inspector', 'inspection', ['_id', 'label', 'signed'], assigned),
]);

const watering = contract(wateringText, ['attendant', 'visitor'], [
  { id:'watering', fields:[field('zone', 'text')] },
], [
  insert('water', 'attendant', 'watering', [field('zone', 'text')], { zone:['input', 'zone'] }),
], [query('waterLog', 'attendant', 'watering', ['_id', 'zone'])]);

const practice = contract(practiceText, ['player'], [
  { id:'practice', fields:[field('minutes', 'integer')] },
], [
  insert('record', 'player', 'practice', [field('minutes', 'integer')], { minutes:['input', 'minutes'] }),
  update('amend', 'player', 'practice', 'minutes', 'integer', owner, ['input', 'minutes']),
], [query('myLog', 'player', 'practice', ['_id', 'minutes'], owner)]);

function openTrial(root, name, spec) {
  const folder = join(root, name);
  const data = join(folder, 'kernel');
  mkdirSync(data, { recursive:true });
  const filename = join(data, 'working.sqlite');
  openKernel(spec, { filename }).close();
  startTrial(filename, { contract:spec, html:'<!doctype html><html><body></body></html>' });
  const trial = createKernelTrial(folder, { modelClient:{ chat() { throw new Error('Offline only'); } } });
  const { kernel } = trial.view();
  const act = (method, actor, id, input = {}) => trial.action({ method, session:kernel.session, actor, id, input });
  return { filename, kernel, close:trial.close, read:(...args) => act('query', ...args),
    write:(...args) => act('command', ...args), caps:actor => act('caps', actor) };
}

function checking() {
  const observations = {};
  return { observations, check(label, actual, expected) {
    assert.deepEqual(actual, expected, label);
    observations[label] = actual;
    return actual;
  } };
}

function testAssignment(root) {
  const trial = openTrial(root, 'assignment', inspection);
  try {
    const { observations, check } = checking();
    const people = trialPeople(trial.kernel, true);
    const inspectors = trial.kernel.actors.filter(actor => actor.roles.includes('inspector'));
    assert.equal(inspectors.length, 2);
    check('Inspector identities from Studio contain only IDs and roles', inspectors,
      inspectors.map(({ id }) => ({ id, roles:['inspector'] })));
    const [a, b] = inspectors.map(({ id }) => id);
    const dispatcher = trial.kernel.actors.find(actor => actor.roles.includes('dispatcher')).id;
    check('Distinct workbench aliases for the two IDs', new Set(people.filter(p => [a, b].includes(p.id)).map(p => p.name)).size, 2);
    check('actor value has string type even before enrolment', validValue(field('person', 'actor'), b), true);
    check('Enrol first inspector', trial.write(a, 'enrol'), written(1));
    check('Unenrolled inspector cannot be assigned', trial.write(dispatcher, 'issue', { label:'样件甲', assignee:b }), denied('issue', 'GUARD'));
    check('Enrol second inspector', trial.write(b, 'enrol'), written(2));
    const roster = check('Dispatcher reads the authorised roster', trial.read(dispatcher, 'eligiblePeople'), rows([
      { _id:1, person:a }, { _id:2, person:b },
    ]));
    check('Inspector has no roster query', trial.read(a, 'eligiblePeople'), denied('eligiblePeople', 'ROLE'));
    check('Assign using the authorised actor field', trial.write(dispatcher, 'issue',
      { label:'样件甲', assignee:roster.rows[1].person }), written(1));
    const first = { _id:1, label:'样件甲', signed:false };
    check('Designated list', trial.read(b, 'assignedInspections'), rows([first]));
    check('Designated detail', trial.read(b, 'assignedInspections', { _id:1 }), rows([first]));
    check('Peer list', trial.read(a, 'assignedInspections'), rows([]));
    check('Peer detail of the same record', trial.read(a, 'assignedInspections', { _id:1 }), rows([]));
    check('Dispatcher has no inspection query', trial.read(dispatcher, 'assignedInspections', { _id:1 }), denied('assignedInspections', 'ROLE'));
    check('Both inspectors have the query capability', [b, a].map(id => trial.caps(id).queries.map(q => q.id)),
      [['assignedInspections'], ['assignedInspections']]);
    check('Only the designated inspector can select record 1 for signing', [b, a].map(id => trial.caps(id).commands.find(op => op.id === 'sign').ids), [[1], []]);
    check('Peer cannot sign the same record', trial.write(a, 'sign', { recordId:1 }), denied('sign', 'TARGET'));
    check('Record unchanged after refusal', trial.read(b, 'assignedInspections', { _id:1 }), rows([first]));
    check('Designated inspector signs', trial.write(b, 'sign', { recordId:1 }), written(1));
    check('Read back signed record', trial.read(b, 'assignedInspections', { _id:1 }), rows([{ ...first, signed:true }]));
    check('Use the other roster ID for a separate record', trial.write(dispatcher, 'issue',
      { label:'样件乙', assignee:roster.rows[0].person }), written(2));
    check('First inspector reads the other assignment', trial.read(a, 'assignedInspections', { _id:2 }),
      rows([{ _id:2, label:'样件乙', signed:false }]));
    check('Second inspector cannot read that assignment', trial.read(b, 'assignedInspections', { _id:2 }), rows([]));
    return observations;
  } finally { trial.close(); }
}

function testHostAttribute(root) {
  // Separate read-only comparison, with the host as the source of the assignment.
  const spec = structuredClone(inspection);
  spec.commands = spec.commands.filter(op => op.id !== 'sign');
  spec.queries.find(q => q.id === 'assignedInspections').where = ['actor.attr', 'onDuty'];
  const trial = openTrial(root, 'attrs', spec);
  try {
    const { observations, check } = checking();
    const [a, b] = trial.kernel.actors.filter(actor => actor.roles.includes('inspector'));
    const dispatcher = trial.kernel.actors.find(actor => actor.roles.includes('dispatcher')).id;
    assert.deepEqual(trial.write(a.id, 'enrol'), written(1));
    assert.deepEqual(trial.write(dispatcher, 'issue', { label:'属性对照', assignee:a.id }), written(1));
    const name = 'assignedInspections';
    const visible = rows([{ _id:1, label:'属性对照', signed:false }]);
    using runtime = openKernel(spec, { filename:trial.filename });
    const designate = (actor, onDuty) => ({ ...actor, attrs:{ onDuty } });
    check('Host supplies true and false to two same-role identities', [
      runtime.query(name, designate(a, true), {}, { id:1 }),
      runtime.query(name, designate(b, false), {}, { id:1 }),
    ], [visible, rows([])]);
    check('Changing the trusted assignment changes who can read', [
      runtime.query(name, designate(a, false), {}, { id:1 }),
      runtime.query(name, designate(b, true), {}, { id:1 }),
    ], [rows([]), visible]);
    check('Runtime does not enforce unique assignment of a host attribute', [a, b].map(actor =>
      runtime.query(name, designate(actor, true), {}, { id:1 })), [visible, visible]);
    const error = { status:'error', code:'EXPRESSION', ruleId:name };
    check('String is not a Boolean host attribute', runtime.query(name, designate(a, 'true'), {}, { id:1 }), error);
    check('Studio identities without that attribute fail on an existing record', [a, b].map(actor =>
      trial.read(actor.id, name, { _id:1 })), [error, error]);
    return observations;
  } finally { trial.close(); }
}

function testShared(root) {
  const trial = openTrial(root, 'watering', watering);
  try {
    const { observations, check } = checking();
    const [a, b] = trial.kernel.actors.filter(actor => actor.roles.includes('attendant')).map(({ id }) => id);
    const guest = trial.kernel.actors.find(actor => actor.roles.includes('visitor')).id;
    check('First attendant writes', trial.write(a, 'water', { zone:'北区' }), written(1));
    const sameRecord = rows([{ _id:1, zone:'北区' }]);
    for (const actor of [a, b]) {
      check(`${actor} sees the shared list`, trial.read(actor, 'waterLog'), sameRecord);
      check(`${actor} sees the same detail`, trial.read(actor, 'waterLog', { _id:1 }), sameRecord);
    }
    check('Second attendant adds to the same log', trial.write(b, 'water', { zone:'南区' }), written(2));
    check('First attendant reads the second entry', trial.read(a, 'waterLog', { _id:2 }), rows([{ _id:2, zone:'南区' }]));
    check('Visitor cannot list', trial.read(guest, 'waterLog'), denied('waterLog', 'ROLE'));
    check('Visitor cannot read the same detail', trial.read(guest, 'waterLog', { _id:1 }), denied('waterLog', 'ROLE'));
    return observations;
  } finally { trial.close(); }
}

function testPersonal(root) {
  const trial = openTrial(root, 'practice', practice);
  try {
    const { observations, check } = checking();
    const [a, b] = trial.kernel.actors.map(({ id }) => id);
    check('Workbench recognises an exact creator filter', trialScope(trial.kernel), 'own');
    check('First player writes', trial.write(a, 'record', { minutes:18 }), written(1));
    check('Second player can start independently', trial.write(b, 'record', { minutes:23 }), written(2));
    const first = rows([{ _id:1, minutes:18 }]);
    check('First player list', trial.read(a, 'myLog'), first);
    check('Second player list', trial.read(b, 'myLog'), rows([{ _id:2, minutes:23 }]));
    check('Creator sees detail', trial.read(a, 'myLog', { _id:1 }), first);
    check('Peer cannot see that same detail', trial.read(b, 'myLog', { _id:1 }), rows([]));
    check('Creator cannot see the peer detail either', trial.read(a, 'myLog', { _id:2 }), rows([]));
    check('Peer cannot amend first record', trial.write(b, 'amend', { recordId:1, minutes:25 }), denied('amend', 'TARGET'));
    check('First record unchanged', trial.read(a, 'myLog', { _id:1 }), first);
    check('Creator may amend first record', trial.write(a, 'amend', { recordId:1, minutes:26 }), written(1));
    check('Creator reads own new value', trial.read(a, 'myLog', { _id:1 }), rows([{ _id:1, minutes:26 }]));
    return observations;
  } finally { trial.close(); }
}

async function testCoverage(root) {
  const actors = { issuer:{ roles:['dispatcher'] }, designated:{ roles:['inspector'] } };
  const query = 'assignedInspections';
  const positive = [{ _id:1, label:'条件对照', signed:false }];
  const steps = [
    { actor:'designated', command:'enrol', expect:{ id:1 } },
    { actor:'issuer', command:'issue', input:{ label:'条件对照', assignee:'designated' }, expect:{ id:1 } },
    { actor:'designated', query, expect:{ rows:positive } },
    { actor:'designated', query, id:1, expect:{ rows:positive } },
    { actor:'issuer', query, id:1, expect:{ reject:'ROLE' } },
  ];
  const counterexample = [
    { actor:'peer', query, expect:{ rows:[] } },
    { actor:'peer', query, id:1, expect:{ rows:[] } },
  ];
  const roleOnly = structuredClone(inspection);
  roleOnly.queries.find(q => q.id === query).where = true;
  async function verify(name, spec, probes, people) {
    const dir = join(root, name);
    mkdirSync(dir);
    let stubCalls = 0, revisionRequests = 0;
    const { verification } = await verifyExpectations({
      dir, candidate:{ contract:spec }, sources:spec.sources,
      ask(stage, prompt, input, retry) {
        assert.equal(stage, 'expectation');
        assert.equal(retry, 0);
        assert.match(prompt, /同角色另一人/u);
        assert.ok(input.queries.every(q => !Object.hasOwn(q, 'where')));
        stubCalls++;
        return JSON.stringify({ actors:people, scenarios:[{ id:'assignment', sources:['s1'], steps:probes }] });
      },
      revise() { revisionRequests++; return { error:'OFFLINE_NO_REVISION' }; },
    });
    return { aligned:verification.aligned, stubCalls, revisionRequests, disagreements:verification.disagreements };
  }
  const weak = await verify('weak-role-only', roleOnly, steps, actors);
  const peers = { ...actors, peer:{ roles:['inspector'] } };
  const strong = await verify('strong-role-only', roleOnly, [...steps, ...counterexample], peers);
  const correct = await verify('strong-assignment', inspection, [...steps, ...counterexample], peers);
  assert.deepEqual(weak, { aligned:true, stubCalls:1, revisionRequests:0, disagreements:[] });
  assert.equal(strong.aligned, false);
  assert.equal(strong.revisionRequests, 1);
  assert.deepEqual(strong.disagreements.map(({ actor, query, id, expected, actual }) =>
    [actor.id, query, id, expected, actual]), [
    ['peer', query, undefined, rows([]), rows(positive)],
    ['peer', query, 1, rows([]), rows(positive)],
  ]);
  assert.deepEqual(correct, { aligned:true, stubCalls:1, revisionRequests:0, disagreements:[] });
  return { roleOnlySingleInspector:weak, roleOnlyWithPeer:strong, designatedWithPeer:correct };
}

const temp = realpathSync(tmpdir());
const root = mkdtempSync(join(temp, 'aisep-identity-'));
try {
  const report = {
    node:process.version, modelCalls:0, listeners:0,
    designatedInspector:{ text:inspectionText, ...testAssignment(root) },
    hostAttribute:testHostAttribute(root),
    sharedGreenhouse:{ text:wateringText, ...testShared(root) },
    personalPractice:{ text:practiceText, ...testPersonal(root) },
    independentCoverage:await testCoverage(root),
  };
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
} finally {
  const resolved = realpathSync(root);
  if (dirname(resolved) !== temp || !basename(resolved).startsWith('aisep-identity-')) throw new Error('Unexpected scratch path');
  rmSync(resolved, { recursive:true, force:true });
}
