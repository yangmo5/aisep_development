// The directed feedback scenarios come from the synthetic continuity replay documented in README.md.
export const feedback = {
  text: '提交人填写意见正文，指定一位接收人，并标记为私密或协阅。目前所有意见都只由指定接收人读取，同角色的另一位也不能读。',
  revision: '标成协阅的意见给两位接收人看；私密意见仍然只给指定接收人，提交人也不能查看。',
  primary: 'reader-1', peer: 'reader-2',
  private: '仅指定接收人的处理意见', shared: '协阅范围的处理意见',
};

const submitter = { id: 'writer-1', roles: ['writer'] };
const reader = { id: feedback.primary, roles: ['reader'] };
const peer = { id: feedback.peer, roles: ['reader'] };
const command = (actor, command, input, id = 1) => ({ actor, command, input,
  expect: typeof id === 'number' ? { status: 'ok', id } : { status: 'denied', code: id, ruleId: command } });
const query = (actor, query, rows, id) => ({ actor, query, ...(id !== undefined && { id }), expect: { status: 'ok', rows } });
const field = (id, type) => ({ id, type, required: true });
const input = id => ['input', id];
const scenario = (id, ...steps) => ({ id, steps });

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

function directedSameRole() {
  const first = { body: feedback.private, category: 'private', recipient: reader.id };
  const second = { body: feedback.shared, category: 'review', recipient: reader.id };
  return scenario('directedSameRole', command(submitter, 'sendFeedback', first),
    command(submitter, 'sendFeedback', second, 2),
    query(reader, 'readFeedback', [{ _id: 1, ...first }, { _id: 2, ...second }]),
    query(peer, 'readFeedback', []),
    query(peer, 'readFeedback', [], 1),
    query(peer, 'readFeedback', [], 2));
}

export function feedbackReplies({ initial = false, widened = false } = {}) {
  const category = { ...field('category', 'enum'), values: ['private', 'review'] };
  const fields = [field('body', 'text'), category, field('recipient', 'actor')];
  const assigned = ['eq', ['row', 'recipient'], ['actor.id']];
  const where = initial ? assigned : widened ? true : ['or', assigned, ['eq', ['row', 'category'], 'review']];
  const text = initial ? feedback.text : feedback.revision;
  const sources = initial ? [] : [{ id: 'r1', text: feedback.text }];
  const source = initial ? 'r1' : 'r2';
  sources.push({ id: source, text });
  const licensed = { body: feedback.shared, category: 'review', recipient: reader.id };
  const example = scenario('onlyTheLicensedRow', command(submitter, 'sendFeedback', licensed),
    command(submitter, 'sendFeedback', { ...licensed, body: '' }, 'GUARD'),
    query(reader, 'readFeedback', [{ _id: 1, ...licensed }]),
    query(peer, 'readFeedback', [{ _id: 1, ...licensed }]),
    query(peer, 'readFeedback', [{ _id: 1, ...licensed }], 1));
  const checks = initial ? [directedSameRole()] : [example];
  const contract = { version: 'rdl-k/1', roles: ['writer', 'reader'], gaps: [], invariants: [], sources,
    entities: [{ id: 'feedback', fields }],
    commands: [{ id: 'sendFeedback', roles: ['writer'], input: fields, guard: ['gt', ['len', input('body')], 0], sources: ['r1'],
      effects: [{ op: 'insert', entity: 'feedback', set: { body: input('body'), category: input('category'), recipient: input('recipient') } }],
      modifies: ['feedback.body', 'feedback.category', 'feedback.recipient'], ensures: [] }],
    queries: [{ id: 'readFeedback', roles: ['reader'], entity: 'feedback', where, sources: [source],
      fields: ['_id', 'body', 'category', 'recipient'], order: [{ field: '_id', direction: 'asc' }] }],
    scenarios: checks.map(item => ({ ...item, sources: [source] })),
  };
  return [contract, independent(text, checks)];
}
