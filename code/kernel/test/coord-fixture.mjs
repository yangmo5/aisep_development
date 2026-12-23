import assert from 'node:assert/strict';

export function trace(onEnd = () => {}) {
  const nodes = new Map(), events = [], decisions = [];
  const api = {
    start(info) {
      const actual = `actual-${nodes.size + 1}`;
      assert(info.dependsOn.every(id => nodes.has(id)));
      nodes.set(actual, { ...info, actual });
      events.push({ event: info.status === 'pending' ? 'pending' : 'start', actual, task: info.id });
      return actual;
    },
    end(actual, info) {
      const node = nodes.get(actual);
      assert(node);
      events.push({ event: info.status, actual, task: node.id, ...(info.code && { code: info.code }) });
      node.status = info.status;
      if (info.artifact) node.artifact = info.artifact;
      onEnd(node, info);
    },
    decide(info) { decisions.push(info); },
  };
  return { api, nodes, events, decisions, task: id => [...nodes.values()].filter(entry => entry.id === id) };
}

export const actors = {
  a: { id: 'a', roles: ['member'] }, b: { id: 'b', roles: ['member'] }, imported: { id: 'imported', roles: ['member'] },
};

// An imported display alias can occur on distinct rows and carries no permission.
export function entryContract({ legacy = false, relaxed = false } = {}) {
  const rule = { roles: ['member'], sources: ['request'] };
  const fields = [{ id: 'alias', type: 'text', required: true },
    ...(!legacy ? [{ id: 'ownerKey', type: 'text', required: true }] : [])];
  const modifies = fields.map(({ id }) => `entry.${id}`);
  const commands = [{ ...rule, id: 'create', input: [{ id: 'alias', type: 'text', required: true }],
    guard: true, effects: [{ op: 'insert', entity: 'entry', set: { alias: ['input', 'alias'],
      ...(!legacy && { ownerKey: ['actor.id'] }) } }], modifies, ensures: [] }];
  if (!legacy) commands.push({ ...rule, id: 'remove', input: [{ id: 'id', type: 'integer', required: true }],
    target: { entity: 'entry', by: 'id' }, guard: relaxed ? true : ['eq', ['row', 'ownerKey'], ['actor.id']],
    effects: [{ op: 'delete', entity: 'entry' }], modifies, ensures: [] });
  return { version: 'rdl-k/1', roles: ['member'], sources: [{ id: 'request', text: 'Each actor removes only their own entry.' }],
    entities: [{ id: 'entry', fields }], commands,
    queries: [{ ...rule, id: 'list', entity: 'entry', input: [], where: true,
      fields: ['_id', '_createdBy', ...fields.map(f => f.id)], order: [{ field: '_id', direction: 'asc' }] }],
    invariants: [], scenarios: [], gaps: [] };
}
