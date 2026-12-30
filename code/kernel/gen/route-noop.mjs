import { createHash } from 'node:crypto';
import { diffRules } from './change.mjs';
import { canonicalRuleRefs } from './product-review.mjs';
import { validatePresentation, walkPresentationNode } from '../dsl/presentation.mjs';

// Only declarative public interface metadata is sent for the one-off semantic
// review. Do not copy HTML, free text, sample rows, defaults, expressions,
// source history, or extern implementations from the working snapshot.
export function vetoPresenceInput(previous, text) {
  const { contract, presentation, labels = {} } = previous ?? {};
  if (!contract || !presentation || !validatePresentation(contract, presentation).ok) return;
  if ([...(contract.commands ?? []), ...(contract.queries ?? [])].some(item => item.impl)) return;
  if ((contract.gaps ?? []).length) return;
  let incomplete = false;
  const label = value => {
    if (typeof value !== 'string' || !value.trim()) return undefined;
    const text = value.trim();
    // Omit obvious data or executable content even when it is placed in an
    // interface label. An incomplete projection cannot prove absence.
    if (text.length > 100 || /[<>\r\n]|https?:\/\/|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:\+?\d[\d ()-]{7,}\d)/iu.test(text)) {
      incomplete = true;
      return undefined;
    }
    return text;
  };
  const labeled = (object, key, value) => {
    const safe = label(value);
    if (safe) object[key] = safe;
  };
  const fields = list => (Array.isArray(list) ? list : []).map(field => ({ id: field.id, type: field.type }));
  const operations = ['commands', 'queries'].flatMap(group => (contract[group] ?? []).map(item => {
    const operation = { ref: `${group}.${item.id}`, roles: item.roles, input: fields(item.input) };
    labeled(operation, 'label', labels[group]?.[item.id]);
    if (item.target) operation.target = { entity: item.target.entity, by: item.target.by };
    if (group === 'commands') operation.effects = (item.effects ?? []).map(effect => ({
      op: effect.op, entity: effect.entity, fields: Object.keys(effect.set ?? {}),
    }));
    else { operation.entity = item.entity; operation.fields = item.fields; }
    return operation;
  }));
  const entities = (contract.entities ?? []).map(entity => {
    const result = { id: entity.id, fields: fields(entity.fields) };
    labeled(result, 'label', labels.entities?.[entity.id]);
    for (const field of result.fields) labeled(field, 'label', labels.fields?.[entity.id]?.[field.id]);
    return result;
  });
  const views = presentation.views.map(view => {
    const result = { id: view.id, roles: view.roles, nodes: [] };
    labeled(result, 'title', view.title);
    walkPresentationNode(view.root, (node, parent, slot) => {
      const current = { id: node.id, type: node.type,
        ...(parent?.id && { parent: parent.id }), ...(slot && { slot }),
        ...(node.command && { command: node.command }), ...(node.query && { query: node.query }),
        ...(node.field && { field: node.field }), ...(node.visibleTo && { visibleTo: node.visibleTo }) };
      for (const key of ['label', 'title', 'triggerLabel', 'submitLabel']) labeled(current, key, node[key]);
      for (const key of ['fields', 'columns', 'items', 'steps']) if (Array.isArray(node[key])) {
        current[key] = node[key].map(entry => {
          const item = { ...(entry.id && { id: entry.id }), ...(entry.name && { name: entry.name }),
            ...(entry.field && { field: entry.field }) };
          labeled(item, 'label', entry.label);
          return item;
        });
      }
      result.nodes.push(current);
    });
    return result;
  });
  const operationRefs = operations.map(item => item.ref);
  const input = { text, entities, operations, presentation: { views }, operationRefs };
  if (incomplete || Buffer.byteLength(JSON.stringify(input)) > 32000) return;
  return input;
}

// Only an actually empty delta can take this path; unknown or substantive
// changes remain with the normal authoring and independent verification path.
export function isEmptyDelta(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const delta = value.contractDelta;
  if (!delta || typeof delta !== 'object' || Array.isArray(delta)) return false;
  if (Object.keys(value).some(key => !['contractDelta', 'labels', 'design'].includes(key))) return false;
  return Object.values(delta).every(item => Array.isArray(item) && item.length === 0);
}

export function absentFeatureVeto(text, previous) {
  if (typeof text !== 'string') return;
  const quote = text.trim();
  // This deliberately accepts only a single, explicit feature-level veto.
  // Conditions, mixed requests and indirect language require normal analysis.
  const cn = /^(?:我)?(?:现在|以后|暂时)?(?:不要|不需要|无需|不做|不加|不提供|不支持)([\p{L}\p{N}_ -]{1,36}?)功能[。.!！]?$/u.exec(quote);
  const cnFeatureFirst = /^(?:这个产品|这个|这里)?(?:不需要|不要|不提供|不支持|无需)([\p{L}\p{N}_ -]{1,36}?)功能[。.!！]?$/u.exec(quote);
  const cnShort = /^(?:我)?(?:暂时|以后|现在)?(?:不需要|不做|不加|不要)([\p{L}\p{N}_ -]{1,24}?)[。.!！]?$/u.exec(quote);
  const en = /^(?:no\s+|(?:please\s+)?(?:don't|do not)\s+(?:add|include|enable|support)\s+)(?:an?\s+|the\s+)?([a-z][a-z0-9 -]{0,35}?)(?:\s+feature)?[.!]?$/iu.exec(quote);
  const subject = (cn?.[1] ?? cnFeatureFirst?.[1] ?? cnShort?.[1] ?? en?.[1])?.trim();
  if (!subject || /(?:同时|并且|以及|但是|不过|如果|除非|还有|而且|但|和|与|或|\b(?:and|or|but|unless|if|while)\b)/iu.test(subject) ||
      !en && /(?:增加|新增|添加|删除|移除|停用|启用|恢复|允许|禁止|界面|页面|样式|布局|整理|修改|调整|现在|以后|暂时|这次|之后|再)/u.test(subject)) return;
  if (!previous?.contract) return;
  const id = `user-${createHash('sha256').update(subject.normalize('NFKC').toLocaleLowerCase()).digest('hex').slice(0, 20)}`;
  return { kind: 'reject', id, subject, label: en ? subject : `${subject}功能`, quote };
}

export function needsViewClarification(text) {
  if (typeof text !== 'string') return false;
  const value = text.trim();
  if (/[，,；;。.!！?？\n].+\S/u.test(value) || /(?:同时|并且|以及|但是|不过|如果|除非|还有|而且)/u.test(value)) return false;
  if (/(?:增加|新增|添加|删除|移除|停用|启用|允许|禁止|权限|角色|规则|功能|字段|流程|状态)/u.test(value)) return false;
  return /(?:界面|页面|视图|布局|外观|区域|区)/u.test(value) && /(?:整理|简洁|简化|调整|美化|优化|重排|紧凑)/u.test(value) ||
    /\b(?:interface|screen|page|layout|ui)\b/iu.test(value) && /\b(?:cleaner|simpler|simplify|tidy|streamline|rearrange|clean\s+up)\b/iu.test(value) &&
    !/\b(?:add|remove|delete|enable|disable|allow|permission|role|rule|feature|field|workflow|data)\b/iu.test(value);
}

// A model may delegate a whole mixed request to the page.  A second clause
// containing an explicit change to business behavior must still be drafted.
// Pure page-element changes remain eligible for the view route.
export function hasMixedBusinessDirective(text) {
  if (typeof text !== 'string' || !/(?:界面|页面|视图|布局|外观|区域|区)|\b(?:interface|screen|page|layout|ui)\b/iu.test(text)) return false;
  const clauses = text.split(/[，,；;。.!！\n]|同时|并且|以及|而且|\b(?:and|also|while|but)\b/iu).map(part => part.trim()).filter(Boolean);
  return clauses.some(clause => {
    if (/^(?:不要|无需|不必)(?:改变|修改|调整)(?:现有|原有|任何)?(?:业务|规则|功能)/u.test(clause)) return false;
    if (/^(?:do not|don't|without)\s+(?:change|modify|alter)\s+(?:the\s+|any\s+|existing\s+)*(?:business|rules?|features?)/iu.test(clause)) return false;
    if (!/(?:增加|新增|添加|加上|删除|移除|取消|停用|启用|禁止|允许|开放|限制)|\b(?:add|remove|delete|enable|disable|allow|permit|block|restrict|create|require)\b/iu.test(clause)) return false;
    const behavior = /(?:功能|规则|权限|角色|字段|流程|状态|操作|数据|记录)|\b(?:features?|rules?|permissions?|roles?|fields?|workflows?|states?|actions?|data|records?)\b/iu.test(clause);
    const appearance = /(?:界面|页面|视图|布局|颜色|字号|卡片|标题|图标|间距|样式|外观)|\b(?:interface|screen|page|layout|ui|colors?|fonts?|cards?|titles?|icons?|spacing|styles?|buttons?)\b/iu.test(clause);
    return behavior || !appearance;
  });
}

export function explicitReaccepts(text, defaults) {
  if (typeof text !== 'string') return [];
  const phrase = text.trim().replace(/[。.!！]+$/u, '');
  if (!phrase || /[，,；;。.!！?？\n]|(?:同时|并且|以及|但是|不过|如果|除非|还有|而且|不要|不需要|不允许|不能|禁止|无需)/u.test(phrase)) return [];
  const escaped = value => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return (Array.isArray(defaults) ? defaults : []).filter(item => {
    if (!item?.id || (item.active !== false && item.decisionStatus !== 'rejected')) return false;
    return [item.subject, item.label].filter(value => typeof value === 'string' && value.trim())
      .some(value => {
        const name = escaped(value.trim());
        return new RegExp(`^(?:(?:现在|以后|这次|我想|我希望|请|决定|改为|改成|重新|还是)\\s*)*(?:恢复|启用|开启|增加|添加|加上|要|需要|支持|允许)(?:这个|该)?${name}(?:功能)?(?:了|吧)?$`, 'u').test(phrase)
          || new RegExp(`^(?:现在|这次|请|重新)?把${name}(?:功能)?(?:加回来|恢复|开启|启用)(?:了|吧)?$`, 'u').test(phrase);
      });
  }).map(item => item.id);
}

// Reject direct contradictions even when the author gives an existing feature
// a new identifier. Semantic equivalents without a shared label need a
// separate independent assessment; this check does not claim to prove absence.
export function directVetoConflicts(previous, candidate, reaccepted = []) {
  if (!previous?.contract || !candidate?.contract) return [];
  const allowed = new Set(reaccepted.map(value => String(value).toLowerCase()));
  const changes = diffRules(previous, candidate).filter(item => item.kind !== 'removed');
  const labels = candidate.labels ?? {};
  const conflicts = [];
  for (const decision of previous.aiDefaults ?? []) {
    if (!decision?.id || allowed.has(decision.id.toLowerCase()) ||
        (decision.active !== false && decision.decisionStatus !== 'rejected')) continue;
    const refs = new Set(canonicalRuleRefs(decision.ruleRefs));
    const subject = typeof decision.subject === 'string' ? decision.subject.trim().toLocaleLowerCase() : '';
    for (const change of changes) {
      const ref = `${change.group}.${change.id}`;
      const after = change.after;
      const actor = decision.scope?.actor;
      const executable = !['commands', 'queries'].includes(change.group) ||
        (after && after.guard !== false && after.where !== false && (!actor || after.roles?.includes(actor)));
      if (!executable) continue;
      const names = [change.id, labels[change.group]?.[change.id], JSON.stringify(after)].filter(Boolean).join(' ').toLocaleLowerCase();
      if (refs.has(ref) || (subject && names.includes(subject))) conflicts.push({ id: decision.id, ref });
    }
  }
  return conflicts;
}

export function unimplementedReaccepts(previous, candidate, reaccepted = []) {
  const evidenced = new Set(directVetoConflicts(previous, candidate)
    .filter(item => /^(?:commands|queries)\./u.test(item.ref)).map(item => item.id));
  return reaccepted.filter(id => !evidenced.has(id));
}

// This is an interface-level review alongside the existing independent
// expectation call. It cannot prove semantic absence by itself: unknown or
// omitted judgments must block, and any later rule revision needs a new check.
export function vetoReviewInput(previous, candidate, reaccepted = []) {
  if (!previous?.contract || !candidate?.contract) return;
  const allowed = new Set(reaccepted.map(id => String(id).toLowerCase()));
  const decisions = (previous.aiDefaults ?? []).filter(item => item?.origin === 'user' && item.id &&
    !allowed.has(item.id.toLowerCase()) && (item.active === false || item.decisionStatus === 'rejected') &&
    typeof item.summary === 'string' && item.summary.trim()).map(item => ({ id: item.id, quote: item.summary }));
  const changes = diffRules(previous, candidate).filter(change => change.kind !== 'removed' &&
    ['commands', 'queries'].includes(change.group) && change.after?.guard !== false && change.after?.where !== false);
  if (!decisions.length || !changes.length) return;
  const operations = changes.map(({ group, id, kind, after }) => ({
    ref: `${group}.${id}`, kind,
    ...(candidate.labels?.[group]?.[id] && { label: candidate.labels[group][id] }),
    roles: after.roles, input: after.input, ...(after.target && { target: after.target }),
    ...(group === 'queries' && { entity: after.entity, fields: after.fields }),
  }));
  const pairs = decisions.flatMap(decision => operations.map(operation => ({ decisionId: decision.id, ruleRef: operation.ref })));
  const signature = createHash('sha256').update(JSON.stringify({ changes, operations })).digest('hex');
  return { input: { decisions, operations, pairs }, signature };
}

export function vetoReviewFailures(review, checks) {
  if (!review) return [];
  const entries = Array.isArray(checks) ? checks : [];
  return review.input.pairs.flatMap(pair => {
    const matches = entries.filter(item => item?.decisionId === pair.decisionId && item?.ruleRef === pair.ruleRef);
    return matches.length === 1 && matches[0].verdict === 'unrelated' ? []
      : [{ id: pair.decisionId, ref: pair.ruleRef, verdict: matches.length === 1 ? matches[0].verdict ?? 'unknown' : 'unknown' }];
  });
}
