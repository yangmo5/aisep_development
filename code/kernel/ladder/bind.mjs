import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openKernel } from '../runtime/runtime.mjs';

const prompt = `只做独立评测绑定，绝不生成业务规则或预期。把冻结检查中的每个身份、动作和读取操作唯一对应到 caps 接口。输出 JSON
{"roles":{"身份代号":"角色id"},"actions":{"每个do动作":{"id":"命令id","input":"正文或目标编号的输入id"}},"query":{"id":"列表和按编号查的共同查询id","field":"正文字段id"},"topics":["与各 topic 对应的问题或选项中的连续原文"],"button":"执行浏览器动作的按钮可见名称","ambiguous":[]}。
同角色的不同人仍有不同身份。只有外部人员没有适用角色时可填 null。topics 按顺序逐项判断问题卡是否真正涉及，缺少则标歧义，不从用户答案补齐。找不到或不唯一时把具体项放进 ambiguous，禁止猜测。只看给出的接口和控件。`;

const valid = ok => { if (!ok) throw Object.assign(new Error('BINDING_INVALID'), { code: 'BINDING_INVALID' }); };

export async function bind({ ask, level, contract, externDir, dir, decisions, html }) {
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
  const controls = [...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button\s*>/giu)].map(m => m[1].replace(/<[^>]*>/gu, '').trim());
  const raw = await ask('binding', prompt, { actors, checks, browser, topics, decisions, caps, controls });
  let binding;
  try { binding = JSON.parse(raw); } catch { binding = { invalid: raw }; }
  writeFileSync(join(dir, 'bindings.json'), JSON.stringify(binding, null, 2) + '\n');
  valid(binding?.roles && binding.actions && binding.query && typeof binding.button === 'string' && binding.button.trim());
  valid(!binding.ambiguous || (Array.isArray(binding.ambiguous) && binding.ambiguous.length === 0));
  const quotes = decisions.flatMap(d => [d.text, ...d.options]);
  valid(topics.every((_, i) => typeof binding.topics?.[i] === 'string' && binding.topics[i].trim() &&
    quotes.some(q => q.includes(binding.topics[i]))));
  const identities = {};
  for (const id of Object.keys(actors)) {
    const role = binding.roles[id];
    const outside = checks.some(s => s.by === id && s.outside);
    valid(contract.roles.includes(role) || (outside && role === null));
    identities[id] = { id, roles: role === null ? [] : [role] };
  }
  const query = contract.queries.find(q => q.id === binding.query.id);
  valid(query?.fields.includes('_id') && query.fields.includes(binding.query.field));
  valid(contract.entities.find(e => e.id === query.entity).fields.some(f => f.id === binding.query.field && f.type === 'text'));
  for (const step of [...checks, browser]) {
    if (step.reopen || step.outside) continue;
    const view = caps[binding.roles[step.by]];
    if (!step.do) {
      valid(view.queries.some(q => q.id === query.id));
      continue;
    }
    const action = binding.actions[step.do];
    const op = view.commands.find(c => c.id === action?.id);
    const input = op?.input.find(f => f.id === action.input);
    valid(input && (step.target ? op.target?.by === input.id && op.target.entity === query.entity : !op.target && input.type === 'text'));
  }
  return { ...binding, actors: identities, entity: query.entity };
}
