import { isDeepStrictEqual as equal } from 'node:util';
import { evidenceRoot, groups, main, parseScope, readCases, receiptReader } from './candidate-evidence.mjs';

const dispositions = { asked: '已提问', given: '原话已决定', design: '交给设计', outside: '范围外', deferred: '暂缓', unresolved: '未处理' };
const shown = value => String(value ?? '').replace(/\s+/gu, ' ').trim()
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replace(/[\\`*_\[\]]/gu, '\\$&');

function excerpt(natural, limit = 160) {
  const clean = natural?.replace(/^\s*#{1,6} .+$/gmu, '').replace(/\*\*|__/gu, '').trim().replace(/\s+/gu, ' ') ?? '';
  const chars = Array.from(clean);
  if (chars.length <= limit) return shown(clean);
  const prefix = chars.slice(0, limit).join('');
  const last = Math.max(prefix.lastIndexOf('。'), prefix.lastIndexOf('！'), prefix.lastIndexOf('？'), prefix.lastIndexOf('. '));
  return shown(last > limit / 2 ? prefix.slice(0, last + 1) : prefix) + '…';
}

function recommendation(saved, decision) {
  const position = /^o(\d+)$/u.exec(saved?.optionId ?? '');
  const option = position ? Number(position[1]) + 1 : saved ? null : decision.options?.length && 1;
  if (saved?.kind === 'practice' && saved.practice?.id && saved.practice.version) {
    return { option, practice: `${saved.practice.id}@${saved.practice.version}` };
  }
  if (saved?.kind === 'ai' || !saved && decision.reason && option) return { option, ai: true };
  return { option };
}

function view(receipt) {
  const { result, group, attempts } = receipt;
  if (!result) return { state: '缺回执' };
  if (result.error || result.total?.stopped) return { state: `运行失败 · ${result.error ?? result.total.stopped}` };
  if (group === 'A') return { natural: result.natural };
  const review = attempts.find(row => row.input.stage === 'productReview')?.input.data;
  const open = new Set((review?.open ?? []).map(row => row.text));
  return {
    brief: result.brief,
    questions: (result.decisions ?? []).map((decision, index) => ({ text: decision.text, options: decision.options,
      recommendation: recommendation(result.recommendations?.[index], decision) })),
    routes: result.understanding?.choices?.filter(row => open.has(row.text))
      .map(({ text, disposition, question, quote }) => ({ text, disposition, question, quote })),
    practices: (review?.practices ?? []).map(({ id, version }) => version ? `${id}@${version}` : id),
  };
}

const evidenceLink = (scope, group, id, value) => value.state === '缺回执' ? group : `[${group} 回执](./${scope}/${group}/${id}/result.json)`;
const optionList = options => (options ?? []).map((value, index) => `${index + 1}）${shown(value)}`).join(' ｜ ');

function recLabel({ option, practice, ai }) {
  const position = option ? `第 ${option} 项` : '选项未记载';
  return `${position} · ${practice ? `实践 ${shown(practice)}` : ai ? 'AI 建议' : '来源未记载'}`;
}

function routeLabel(row) {
  const chars = Array.from(row.text);
  const topic = chars.length > 55 ? chars.slice(0, 55).join('') + '…' : row.text;
  return `「${shown(topic)}」→ ${dispositions[row.disposition] ?? shown(row.disposition)}${row.question ? ` Q${row.question}` : ''}`;
}

function full(lines, value) {
  lines.push(`  - Brief · ${shown(value.brief) || '未记录'}`);
  if (!value.questions.length) lines.push('  - 0 题');
  for (const [i, q] of value.questions.entries()) {
    lines.push(`  - Q${i + 1} ${shown(q.text)} · ${optionList(q.options)} · **推荐** ${recLabel(q.recommendation)}`);
  }
  if (value.routes?.length) lines.push(`  - 过程分歧 · ${value.routes.map(routeLabel).join(' ｜ ')}`);
  if (value.practices.length) lines.push(`  - 复核收到的实践 · ${value.practices.map(shown).join('、')}`);
}

function differences(lines, c, d) {
  if (c.brief !== d.brief) lines.push(`  - Brief · ${shown(d.brief) || '未记录'}`);
  if (c.questions.length && !d.questions.length) lines.push('  - 0 题');
  else for (let i = 0; i < Math.max(c.questions.length, d.questions.length); i++) {
    const before = c.questions[i];
    const after = d.questions[i];
    if (equal(before, after)) continue;
    if (!after) { lines.push(`  - Q${i + 1} · 本组无此题`); continue; }
    const moved = c.questions.findIndex(question => equal(question, after));
    if (moved >= 0) { lines.push(`  - Q${i + 1} · 对应 C/Q${moved + 1}`); continue; }
    const changed = [];
    if (before?.text !== after.text) changed.push(shown(after.text));
    if (!equal(before?.options, after.options)) changed.push(optionList(after.options));
    if (!equal(before?.recommendation, after.recommendation)) changed.push(`**推荐** ${recLabel(after.recommendation)}`);
    lines.push(`  - Q${i + 1} · ${changed.join(' · ')}`);
  }
  if (!equal(c.routes, d.routes)) {
    const changed = (d.routes ?? []).filter(row => !c.routes?.some(before => equal(before, row))).map(routeLabel);
    for (const row of c.routes ?? []) {
      if (!d.routes?.some(after => after.text === row.text)) changed.push(`「${shown(row.text)}」→ 本组无此记录`);
    }
    if (changed.length) lines.push(`  - 过程分歧 · ${changed.join(' ｜ ')}`);
  }
  if (!equal(c.practices, d.practices)) {
    lines.push(`  - 复核收到的实践 · ${d.practices.map(shown).join('、') || '无'}`);
  }
}

export function reviewMarkdown(root, scope, selected = groups, selection = 'all', { allowHold = false } = {}) {
  const { split } = parseScope(scope);
  const cases = readCases(root, split, selection, { allowHold });
  const read = receiptReader(root, { allowHold });
  const lines = [`# 人工逐题对照 · ${scope}`, '',
    '核对项和排除项取自离线判据。A 展示自由回答摘录。共用 C、D 链接的条目合并展示，D 有差异时只列变动。分歧摘录、完整依据和原回答可按回执核对。', ''];
  for (const { id, domain, text, must, avoid } of cases) {
    lines.push(`## ${id} · ${shown(domain)}`, '', shown(text), '', `**核对** ${shown(must)}　**排除** ${shown(avoid)}`, '');
    const views = Object.fromEntries(selected.map(group => [group, view(read(scope, group, id))]));
    const same = views.C && views.D && equal(views.C, views.D);
    for (const group of groups.filter(value => selected.includes(value))) {
      if (group === 'D' && same) continue;
      const value = views[group];
      let link = evidenceLink(scope, group, id, value);
      if (group === 'C' && same) link += ` · ${evidenceLink(scope, 'D', id, views.D)}`;
      if (value.state) lines.push(`- ${link} · ${shown(value.state)}`);
      else if (group === 'A') lines.push(`- ${link} · ${excerpt(value.natural)}`);
      else if (group === 'D' && views.C && !views.C.state) {
        lines.push(`- ${link} · 差异`);
        differences(lines, views.C, value);
      } else {
        lines.push(`- ${link}`);
        full(lines, value);
      }
    }
    lines.push('');
  }
  return lines.join('\n');
}

if (main(import.meta.url)) {
  const args = process.argv.slice(2);
  const allowHold = args[0] === '--read-final';
  if (allowHold) args.shift();
  const [scope, groupArg = 'A,B,C,D', selection = 'all', ...extra] = args;
  const selected = [...new Set(groupArg.split(','))];
  if (!scope || extra.length || selected.some(group => !groups.includes(group))) {
    throw new Error('review-intent.mjs batch/split [A,B,C,D] [01,02,...]');
  }
  if (allowHold && scope !== 'candidate/hold') throw new Error('Final evidence is in candidate/hold');
  console.log(reviewMarkdown(evidenceRoot, scope, selected, selection, { allowHold }));
}
