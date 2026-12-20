// Independent trial: compare authorized reads, not the rule that generated
// them. One submitted row, a matching draft and a peer's positive control.
// Every handler starts from the same saved state; no assumption about repeats.
import {canonicalHash} from '../../identity.mjs';
import {readerSlots} from './reader-slots.mjs';

const stop = (reason, status = 'unmeasured') => { throw Object.assign(Error(reason), {reason, status}); };
const one = values => values.length === 1 ? values[0] : stop('binding');
const check = (test, reason) => { if (!test) stop(reason, 'failed'); };
const same = (a, b) => canonicalHash(a) === canonicalHash(b);
const supports = (op, person) => !op.allowedRoles.length || op.allowedRoles.includes(person.roleId);
const sortIds = rows => rows.map(r => r.id).sort();
const byId = (rows, id) => one(rows.filter(r => r.id === id));
const numberField = /编号|编码|单号|批号|号码|单据号|\b(?:number|code|id)\b/iu;
const matches = (name, verb) => name.startsWith(verb) || name.endsWith(verb);

export function stageAccessProbe(r, claim, tables, world, row) {
  const c = claim.condition;
  if (r.candidate.queryModule?.queries.length !== 1 || tables.length !== 1) stop('binding');
  const {store, query, columns, updates, creates} = tables[0];
  if (query.inputFields.length || !Array.isArray(r.initial[store]) || r.initial[store].length) stop('initial');
  const author = {roleId: one(r.roles.filter(role => role.name === c.author)).id, number: 1};
  const peer = {...author, number: 2};
  const readers = readerSlots(c.readers, r.roles);
  if (!readers || readers.some(person => person.roleId === author.roleId)) stop('participant');
  const create = one(creates.filter(op => supports(op.action, author)));
  const send = one(updates.filter(op => supports(op.action, author) && matches(op.action.name, c.release)));
  const actions = updates.filter(op => matches(op.action.name, c.handle));
  const handlers = readers.map((person, i) => {
    const permitted = actions.filter(op => supports(op.action, person));
    if (!permitted.length && actions.length === 1) { row.reader = i; stop('missing-permission', 'failed'); }
    return one(permitted);
  });
  const known = new Set([author.roleId, ...readers.map(person => person.roleId)]);
  const otherRoles = r.roles.filter(role => !known.has(role.id) && supports(query, {roleId: role.id}));
  if (otherRoles.length > 4) stop('binding');
  const result = one(columns.filter(f => f.name === c.result || f.name === '结果' || f.name === c.handle + '意见'));
  if (result.valueType.kind !== 'text' || send.fields.length || handlers.some(op => op.fields.length !== 1 ||
      op.fields[0].valueType.kind !== 'text') || !create.fields.length || create.fields.some(f => f.valueType.kind !== 'text')) stop('binding');
  const names = columns.filter(f => /(?:名称|姓名|名字|名|标题|title|name)$/iu.test(f.name));
  const target = 'A-308', sibling = 'A-309', control = 'B-210', shared = '同名试件';
  const sim = world(r);
  const probes = row.probes;
  row.bound = true;
  row.operationId = send.action.id;
  function run(session, person, op, id, extra, expected = 'allowed') {
    const before = structuredClone(session.state);
    const status = session.command(person, op.action, {[op.id]: id, ...extra});
    if (op === create && status !== 'allowed') stop('setup');
    check(status === expected, expected === 'denied' ? 'early-action' : 'unexpected-denial');
    if (status === 'denied') return;
    const others = state => ({...state, [store]: state[store].filter(record => record.id !== id)});
    check(same(others(before), others(session.state)), 'wrong-target');
    check(session.state[store].filter(x => x.id === id).length === 1 && !same(before, session.state), 'no-change');
  }
  function view(session, person, ids, reason) {
    const rows = session.read(person, query);
    check(same(sortIds(rows), [...ids].sort()), reason);
    for (const record of rows) {
      const saved = byId(session.state[store], record.id);
      for (const [key, expr] of Object.entries(query.projection.fields)) {
        if (expr.op === 'get' && expr.record.name === query.rowVariable) check(saved[expr.fieldId] === record[key], 'readback');
      }
    }
    return rows;
  }
  row.at = 'draft';
  for (const [person, id] of [[author, target], [author, sibling], [peer, control]]) {
    const fill = Object.fromEntries(create.fields.map(f => [f.id, numberField.test(f.name) ? 'N-' + id : shared]));
    run(sim, person, create, id, fill);
  }
  const ownerView = session => view(session, author, [target, sibling], 'author-read');
  const peerView = session => view(session, peer, [control], 'peer-read');
  const initial = ownerView(sim), draft = byId(initial, sibling);
  let controlView = peerView(sim);
  // Absence of a display name does not invalidate an observed handoff.
  const sameLabel = names.length > 0 && names.every(f => initial.every(item => item[f.id] === shared));
  for (const role of otherRoles) view(sim, {roleId: role.id, number: 1}, [], 'extra-reader');
  const controls = session => {
    check(same(peerView(session), controlView), 'peer-read');
    const rows = ownerView(session);
    check(same(byId(rows, sibling), draft), 'wrong-target');
    return byId(rows, target);
  };
  for (const [i, person] of readers.entries()) {
    row.reader = i;
    view(sim, person, [], 'draft-read');
    const op = handlers[i];
    run(sim, person, op, sibling, {[op.fields[0].id]: '预先结果'}, 'denied');
  }
  delete row.reader;
  probes.draft = 'own-only';
  row.at = 'release';
  run(sim, author, send, target, {});
  const sent = controls(sim);
  check(!same(sent, byId(initial, target)), 'no-change');
  probes.released = 0;
  for (const [i, person] of readers.entries()) {
    row.reader = i;
    view(sim, person, [target], 'release-read');
    probes.released++;
  }
  // A handler that updates all submitted records would pass with only
  // one pending row. Keep a draft and submit the peer's positive control.
  run(sim, peer, send, control, {});
  const pending = peerView(sim);
  check(!same(controlView, pending), 'no-change');
  controlView = pending;
  check(same(controls(sim), sent), 'wrong-target');
  for (const [i, person] of readers.entries()) {
    row.reader = i;
    view(sim, person, [target, control], 'release-read');
  }
  probes.pending = 'two';
  row.at = 'result';
  probes.handled = probes.ownerResult = 0;
  for (const [i, person] of readers.entries()) {
    row.reader = i;
    const branch = world({...r, initial: sim.state}), op = handlers[i], message = `实测意见 ${i + 1}`;
    run(branch, person, op, target, {[op.fields[0].id]: message});
    probes.handled++;
    check(controls(branch)[result.id] === message, 'owner-result');
    probes.ownerResult++;
  }
  delete row.reader;
  probes.peer = 'own-only';
  probes.untouched = 'retained';
  if (sameLabel) row.matchingLabel = true;
}
