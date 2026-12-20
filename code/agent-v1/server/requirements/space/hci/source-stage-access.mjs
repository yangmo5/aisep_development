// Only verbatim user clauses go in. No generated role, example or expression
// is available here. Each part of a handoff has to be stated separately.
import {fact} from './source-conditions.mjs';

const ownerOnly = /^(?:[^：:]*[：:])?([\p{Script=Han}]{1,8})(?:之|以)?前(?:只有|仅限|只允许)([\p{Script=Han}]{1,12}?)(?:自己|本人)(?:才能|可以|能|可)?(?:查看|看到|看见|看|读到)草稿$/u;
const hidden = /^(?:其他|其它|别的)([\p{Script=Han}]{1,12}?)(?:始终|一直|永远|全程)(?:都)?(?:看不到|看不见|不能查看|不可见|不能看)$/u;
const allowed = /^([\p{Script=Han}、]{1,32}?)(?:都)?(?:可以|可|能)(?:查看|看到|看见|看|读到)(?:并且|并|和)([\p{Script=Han}]{1,8})$/u;
const single = items => items.length === 1 ? items[0] : null;
const uncertain = /(?:暂时|例外|除外|改为|改成|撤回|取消|撤销|不再|无需|改前|原先|改后|或是|或者|不含|改之前|暂不|不需要|未确认|另有)/u;
const sameName = /^同名(?:的)?另(?:一)?[条份笔件单](?:互不影响|不受影响|保持不变|不变)$/u;
const suffixes = '甲乙丙丁';
function readerNames(text) {
  const names = text.split(/、|和|与|及/u);
  if (names.length > 4 || names.some(name => !name || /只有|其他|不|除|仅|必须|所有|部分|指定|[或非]/u.test(name))) return;
  const prefix = names[0].slice(0, -1);
  if (prefix && names[0].endsWith('甲')) {
    for (let i = 1; i < names.length; i++) if (names[i] === suffixes[i]) names[i] = prefix + names[i];
  }
  return names.every(name => name.length <= 12) && new Set(names).size === names.length ? names : null;
}

export function stageAccessFacts(sources) {
  const parts = sources.flatMap(s => s.parts);
  const match = pattern => single(parts.map(p => ({p, m: pattern.exec(p.text)})).filter(x => x.m));
  const before = match(ownerOnly), peer = match(hidden);
  if (!before || !peer || before.m[2] !== peer.m[1]) return [];
  const [, release, author] = before.m;
  const boundaries = [`${release}后`, `${release}以后`, `${release}之后`];
  const sites = [];
  for (const [i, p] of parts.entries()) {
    const boundary = boundaries.find(word => p.text.includes(word));
    if (!boundary) continue;
    const [prefix, tail, ...extra] = p.text.split(boundary);
    // A title may precede the actor, but never discard an unbound
    // condition or silently substitute another person for the sender.
    const actor = prefix.split(/[：:]/u).at(-1);
    const named = actor.startsWith(author) && /^[\p{Script=Han}]{0,2}$/u.test(actor.slice(author.length));
    const unclear = extra.length || (actor && !named) || /[未不无否需须已先再凭才满后]|禁止|直到|仅限|只有|代为/u.test(prefix);
    const next = tail ? p : parts[i + 1];
    if (next?.id !== p.id) continue;
    if (!tail) {
      const original = sources.find(s => s.source.id === p.id).source.text;
      if (!/^[,，\s]+$/u.test(original.slice(p.start + p.text.length, next.start))) continue;
    }
    const m = allowed.exec(tail || next.text);
    if (m) sites.push({p, next, unclear: Boolean(unclear), readers: readerNames(m[1]), handle: m[2]});
  }
  const site = single(sites);
  if (!site?.readers || site.readers.includes(author)) return [];
  const {readers, handle} = site;
  const result = handle + '结果';
  const sees = ['能看到', '能看见', '可以看到', '可以查看', '可查看', '能查看', '可见'];
  const outcome = single(parts.filter(p => sees.some(verb => p.text === result + author + verb || p.text === author + verb + result)));
  if (!outcome) return [];
  const control = single(parts.filter(p => sameName.test(p.text)));
  const basis = [...new Set([before.p, peer.p, site.p, site.next, outcome, control].filter(Boolean))];
  const ambiguous = site.unclear || sources.some(s => s.withdrawn || uncertain.test(s.text)) ||
    parts.some(p => p.conditional || p.grouped || !basis.includes(p));
  // A recognized structure is never a blanket waiver of an extra condition.
  if (!ambiguous) for (const p of basis) p.used = true;
  const access = fact(before.p, 'stageAccess', {author, release, readers, handle, result}, ambiguous, basis.filter(p => p !== control));
  return control ? [access, fact(control, 'sameLabel', {access: access.id}, ambiguous)] : [access];
}

export function expectedStageProbes(c) {
  return {draft: 'own-only', released: c.readers.length, peer: 'own-only', untouched: 'retained',
    handled: c.readers.length, ownerResult: c.readers.length, pending: 'two'};
}
