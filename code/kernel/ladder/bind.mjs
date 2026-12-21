import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openKernel } from '../runtime/runtime.mjs';

const prompt = `只做独立评测绑定，绝不生成业务规则或预期。把冻结检查中的每个身份、动作和读取操作对应到 caps 接口。输出 JSON
{"roles":{"身份代号":"角色id"},"actions":{"每个do动作":{"id":"命令id","input":"正文或目标编号的输入id"}},"queries":[{"id":"读取查询id","field":"该查询投影的正文字段id"}],"topics":["与各 topic 对应的问题或选项中的连续原文"],"button":"执行浏览器动作的按钮可见名称","ambiguous":[]}。
queries 列出读取同一业务实体的所有相关查询（至少一条），每条都须投影 _id 和文本正文。不同角色或内容范围使用不同查询时全部列出，不算歧义。列表和按编号详情都会以当前身份执行所有绑定查询，跳过 ROLE 拒绝并按 _id 合并。每个非 outside 身份至少能使用其中一条。
同角色的不同人仍有不同身份。冻结检查中标有 outside 的身份允许绑定到无对应读取权限的契约角色或 null。列表或详情读不到、被 ROLE 拒绝都是预期的权限结果，不算歧义，不要放进 ambiguous。仍须绑定其他身份使用的查询。不带 outside 的身份必须绑定到契约角色。controls 是浏览器渲染后的可见按钮名，button 必须从中原样选择。topics 按顺序逐项判断问题卡是否真正涉及，缺少则标歧义，不从用户答案补齐。找不到或不唯一时把具体项放进 ambiguous，禁止猜测。只看给出的接口和控件。`;

const valid = ok => { if (!ok) throw Object.assign(new Error('BINDING_INVALID'), { code: 'BINDING_INVALID' }); };

export async function bind({ ask, level, contract, externDir, dir, decisions, controls }) {
  const { actors, topics = [], checks, browser } = level;
  const caps = {};
  {
    using kernel = openKernel(contract, { externDir });
    for (const role of contract.roles) {
      const view = kernel.caps({ id: `role-${role}`, roles: [role] });
      for (const q of view.queries) {
        const { entity, fields } = contract.queries.find(item => item.id === q.id);
        Object.assign(q, { entity, fields });
      }
      for (const op of view.commands) op.target = contract.commands.find(item => item.id === op.id).target;
      caps[role] = view;
    }
  }
  const raw = await ask('binding', prompt, { actors, checks, browser, topics, decisions, caps, controls });
  let binding;
  try { binding = JSON.parse(raw); } catch { binding = { invalid: raw }; }
  // Older archived replies contain a single query. Keep their saved shape intact.
  const queries = binding?.queries === undefined ? [binding?.query] : binding.queries;
  const canRead = role => Array.isArray(queries) && caps[role]?.queries.some(q => queries.some(item => item?.id === q.id));
  // Only an explicit outside read with no query capability may explain an otherwise ambiguous read.
  // The frozen steps still run against this identity, including the negative checks.
  if (Array.isArray(binding?.ambiguous)) {
    const expected = new Set();
    for (const step of checks) {
      if (!step.outside || (!step.list && !step.detail)) continue;
      const role = binding.roles?.[step.by];
      if (role !== null && (!contract.roles.includes(role) || canRead(role))) continue;
      const key = `${step.by}:${step.list ? 'list' : 'detail'}`;
      for (const suffix of ['', ':ROLE', ':读不到']) expected.add(key + suffix);
    }
    binding.ambiguous = binding.ambiguous.filter(item => !expected.has(item));
  }
  if (dir) writeFileSync(join(dir, 'bindings.json'), JSON.stringify(binding, null, 2) + '\n');
  valid(binding?.roles && binding.actions && Array.isArray(queries) && queries.length && typeof binding.button === 'string' && binding.button.trim());
  valid(controls.filter(name => name === binding.button).length === 1);
  valid(!binding.ambiguous || (Array.isArray(binding.ambiguous) && binding.ambiguous.length === 0));
  const quotes = decisions.flatMap(d => [d.text, ...d.options]);
  valid(topics.every((_, i) => typeof binding.topics?.[i] === 'string' && binding.topics[i].trim() &&
    quotes.some(q => q.includes(binding.topics[i]))));
  const identities = {};
  for (const id of Object.keys(actors)) {
    const role = binding.roles[id];
    const outside = checks.some(s => s.by === id && s.outside);
    valid(contract.roles.includes(role) || (outside && role === null));
    valid(outside || canRead(role));
    identities[id] = { id, roles: role === null ? [] : [role] };
  }
  let entity;
  for (const item of queries) {
    const query = contract.queries.find(q => q.id === item?.id);
    valid(query?.fields.includes('_id') && query.fields.includes(item.field));
    entity ??= query.entity;
    valid(query.entity === entity && contract.entities.find(e => e.id === entity).fields
      .some(f => f.id === item.field && f.type === 'text'));
  }
  for (const step of [...checks, browser]) {
    if (!step.do) continue;
    const view = caps[binding.roles[step.by]];
    const action = binding.actions[step.do];
    const op = view.commands.find(c => c.id === action?.id);
    const input = op?.input.find(f => f.id === action.input);
    valid(input && (step.target ? op.target?.by === input.id && op.target.entity === entity : !op.target && input.type === 'text'));
  }
  return { ...binding, actors: identities, entity, queries };
}
