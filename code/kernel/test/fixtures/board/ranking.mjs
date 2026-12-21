import { readFileSync } from 'node:fs';

// K2 checks just the ranking algorithm against the L2 visibility rule.
export function ranking() {
  const c = JSON.parse(readFileSync(new URL('L2.json', import.meta.url), 'utf8'));
  c.sources.push({ id: 'ranking', text: '列表按热度排，置顶永远最前。' });
  const fields = [
    { id: 'pinned', type: 'boolean', default: false },
    { id: 'likes', type: 'integer', default: 0 },
    { id: 'replies', type: 'integer', default: 0 },
  ];
  c.entities[0].fields.push(...fields);
  for (const op of c.commands.filter(op => ['post', 'remove'].includes(op.id))) {
    op.modifies.push(...fields.map(f => `message.${f.id}`));
  }
  const q = c.queries[0];
  q.sources.push('ranking');
  q.fields.push(...fields.map(f => f.id));
  q.order = [{ field: 'pinned', direction: 'desc' }];
  q.impl = { extern: 'heat' };
  const visible = [
    { _id: 1, body: '周五班会', status: 'published', pinned: false, likes: 6, replies: 0 },
    { _id: 2, body: '活动安排', status: 'published', pinned: true, likes: 1, replies: 0 },
    { _id: 3, body: '图书馆见', status: 'published', pinned: false, likes: 2, replies: 2 },
  ];
  const hidden = { _id: 4, body: '操场见', status: 'pending', pinned: true, likes: 99, replies: 0 };
  const initial = { message: [...visible, hidden].map(row => ({
    ...row, _createdBy: 'a', _rev: 1, _createdAt: '2026-12-21T00:00:00.000Z',
  })) };
  const actor = { id: 'b', roles: ['student'] };
  c.scenarios = [{ id: 'heat', sources: ['ranking', 'review'], initial, steps: [
    { actor, query: 'feed', expect: { status: 'ok', rows: [visible[1], visible[2], visible[0]] } },
    { actor, query: 'feed', id: 4, expect: { status: 'ok', rows: [] } },
    { actor, query: 'feed', id: 1, expect: { status: 'ok', rows: [visible[0]] } },
  ] }];
  return c;
}
