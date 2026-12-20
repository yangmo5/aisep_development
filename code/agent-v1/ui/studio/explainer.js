// Explain current structured facts as understanding, implementation and output without creating a specification.
export function openExplainer({view, project, release, onNavigate}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'explainer-dialog';
  dialog.dataset.testid = 'studio-explainer';
  dialog.setAttribute('aria-label', 'Engineering explanation');
  const el = (tag, cls, ...children) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    for (const child of children) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  };
  const close = () => { if (dialog.open) dialog.close(); dialog.remove(); };
  dialog.addEventListener('close', () => dialog.remove());
  dialog.addEventListener('click', event => { if (event.target === dialog) close(); });
  const go = (stage, dock) => { close(); onNavigate?.(stage, dock); };
  const caps = Array.isArray(view?.capabilities) ? view.capabilities : [];
  const reqs = Array.isArray(view?.requirements) ? view.requirements : [];
  const refs = reqs.flatMap(req => Array.isArray(req.ruleRefs) ? req.ruleRefs : []);
  const uniq = (items, key) => [...new Map(items.map(item => [item[key], item])).values()];
  const actions = uniq(refs.filter(ref => ref.kind === 'action'), 'id');
  const queries = uniq(refs.filter(ref => ref.kind === 'query'), 'id');
  const roles = [...new Set(reqs.map(req => req.fields?.subject).filter(Boolean))];
  const policies = reqs.filter(req => req.kind === 'policy');
  const scenarios = Array.isArray(view?.scenarios) ? view.scenarios : [];
  const sources = Array.isArray(view?.source?.clauses) ? view.source.clauses.length : 0;
  const draft = view?.workingDraft || {};
  const byCapability = caps.map(cap => ({
    name: cap.name || cap.id,
    count: cap.counts?.requirements ?? (cap.requirementIds || []).length,
    top: reqs.find(req => req.capabilityId === cap.id),
  })).sort((a, b) => b.count - a.count);
  const topRequirements = reqs.filter(req => req.kind !== 'goal').slice(0, 5);
  const trim = (value, max = 72) => {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    return text.length > max ? text.slice(0, max) + '…' : text;
  };
  const header = el('header', 'explainer-head');
  const heading = el('div');
  heading.append(el('p', 'explainer-kicker', 'Engineering explanation'));
  heading.append(el('h2', '', project?.title || 'Current project'));
  heading.append(el('p', 'explainer-sub', 'Structured facts and expected outputs from the current working version.'));
  const closeButton = el('button', 'btn ghost small', 'Close');
  closeButton.type = 'button'; closeButton.addEventListener('click', close);
  header.append(heading, closeButton);
  const meta = el('div', 'explainer-meta');
  meta.append(el('span', 'studio-chip', 'Working revision r' + (draft.revision ?? '?')));
  meta.append(el('span', 'studio-chip', reqs.length + ' requirements'));
  meta.append(el('span', 'studio-chip', caps.length + ' capabilities'));
  meta.append(el('span', 'studio-chip', sources + ' source clauses'));
  meta.append(el('span', 'studio-chip ' + (release ? 'is-ok' : 'is-warn'), release ? 'Specification confirmed' : 'Specification not confirmed'));
  const body = el('div', 'explainer-body');
  const layer = (number, title, subtitle, ...children) => {
    const section = el('section', 'explainer-layer');
    const head = el('div', 'explainer-layer-head');
    head.append(el('span', 'explainer-number', String(number)));
    const copy = el('div');
    copy.append(el('h3', '', title), el('p', '', subtitle));
    head.append(copy);
    section.append(head, ...children);
    return section;
  };
  const understand = el('div', 'explainer-copy');
  understand.append(el('p', 'explainer-lead', (project?.title || 'Current project') + ': working revision r' + (draft.revision ?? '?') + ' contains ' + reqs.length + ' business requirements across ' + caps.length + ' capabilities.'));
  if (byCapability.length) understand.append(el('p', '', 'Main capabilities: ' + byCapability.slice(0, 4).map(item => item.name + ' (' + item.count + ' requirements)').join(', ') + '.'));
  const reqList = el('div', 'explainer-list');
  for (const req of topRequirements) {
    const row = el('div', 'explainer-row');
    row.append(el('strong', '', trim(req.title || req.statement || req.id, 60)));
    row.append(el('small', '', (req.kind || 'requirement') + ' · ' + ((req.sourceRefs || []).length) + ' sources'));
    reqList.append(row);
  }
  if (reqList.children.length) understand.append(el('p', 'explainer-label', 'Defined requirements'), reqList);
  const capList = el('div', 'explainer-caps');
  for (const item of byCapability.slice(0, 8)) {
    const row = el('div', 'explainer-cap');
    row.append(el('strong', '', item.name), el('span', '', item.count + ' requirements'));
    capList.append(row);
  }
  understand.append(el('p', 'explainer-label', 'Capability coverage'), capList);
  const implement = el('div', 'explainer-copy');
  const stats = el('div', 'explainer-stats');
  for (const [label, value] of [['Role', roles.length || actions.length], ['Command', actions.length], ['Query', queries.length], ['Rule', policies.length], ['Scenario', scenarios.length], ['Source', sources]]) {
    const card = el('div', 'explainer-stat');
    card.append(el('strong', '', String(value)), el('span', '', label));
    stats.append(card);
  }
  implement.append(stats);
  implement.append(el('p', 'explainer-lead', 'Roles, commands, queries, rules and acceptance define the implementation. The DSL graph visualizes the same working version.'));
  const roleList = el('p', '', 'Primary roles: ' + (roles.length ? roles.slice(0, 6).join(', ') : 'Defined by command authorization'));
  const actionList = el('p', '', 'Primary commands: ' + (actions.length ? actions.slice(0, 6).map(item => item.label || item.id).join(', ') : 'No commands available'));
  const queryList = el('p', '', 'Primary queries: ' + (queries.length ? queries.slice(0, 6).map(item => item.label || item.id).join(', ') : 'No queries available'));
  implement.append(roleList, actionList, queryList);
  const actionsRow = el('div', 'explainer-actions');
  const dslButton = el('button', 'btn small', 'View semantic DSL'); dslButton.type = 'button'; dslButton.addEventListener('click', () => go('prototype', 'dsl'));
  const reqButton = el('button', 'btn ghost small', 'View business requirements'); reqButton.type = 'button'; reqButton.addEventListener('click', () => go('prototype', 'requirements'));
  actionsRow.append(dslButton, reqButton); implement.append(actionsRow);
  const output = el('div', 'explainer-copy');
  output.append(el('p', 'explainer-lead', 'Try the prototype, then confirm the specification. This explanation aligns the current understanding with its planned implementation and outputs.'));
  const outputs = el('div', 'explainer-outputs');
  const proto = el('button', 'explainer-output'); proto.type = 'button'; proto.addEventListener('click', () => go('prototype'));
  proto.append(el('strong', '', 'Prototype and semantics'), el('span', '', 'Try declared operations and queries'));
  const spec = el('button', 'explainer-output'); spec.type = 'button'; spec.addEventListener('click', () => go('spec'));
  spec.append(el('strong', '', 'Specification'), el('span', '', release ? 'Confirmed; inspect sources and acceptance' : 'Pending; resolve review items first'));
  const knowledge = el('button', 'explainer-output'); knowledge.type = 'button'; knowledge.addEventListener('click', () => go('prototype', 'knowledge'));
  knowledge.append(el('strong', '', 'Knowledge and sources'), el('span', '', 'Templates, reference material and engineering knowledge'));
  outputs.append(proto, spec, knowledge); output.append(outputs);
  body.append(layer(1, 'Current understanding', 'Business goals and boundaries from the working version.', understand));
  body.append(layer(2, 'Planned implementation', 'Declared roles, commands, queries, rules and acceptance.', implement));
  body.append(layer(3, 'Expected outputs', 'Try behavior in the prototype and confirm the specification.', output));
  const footer = el('footer', 'explainer-footer');
  footer.append(el('span', '', 'Source: working revision r' + (draft.revision ?? '?') + (draft.hash ? ' · ' + String(draft.hash).slice(0, 8) : '') + '. This view creates no new version.'));
  footer.append(el('span', '', 'Engineering visualization'));
  dialog.append(header, meta, body, footer);
  document.body.append(dialog);
  dialog.showModal();
  return {close};
}
