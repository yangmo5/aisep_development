// Conservative presentation checks. These inspect rules, never the current rows.
const isActorId = value => Array.isArray(value) && value.length === 1 && value[0] === 'actor.id';
const rowField = value => Array.isArray(value) && value.length === 2 && value[0] === 'row' && typeof value[1] === 'string'
  ? value[1] : null;

/** True only when the expression necessarily compares a row field to the current actor. */
export function requiresCurrentActor(expression, { field, requiredRoles = new Set() } = {}) {
  if (!Array.isArray(expression)) return false;
  const [op, ...args] = expression;
  if (op === 'eq' && args.length === 2) {
    const name = isActorId(args[0]) ? rowField(args[1]) : isActorId(args[1]) ? rowField(args[0]) : null;
    return Boolean(name && (!field || field === name));
  }
  if (op === 'and') return args.some(arg => requiresCurrentActor(arg, { field, requiredRoles }));
  if (op === 'or') return args.length > 0 && args.every(arg => requiresCurrentActor(arg, { field, requiredRoles }));
  if (op === 'if' && args.length === 3) {
    const [condition, yes, no] = args;
    if (Array.isArray(condition) && condition[0] === 'actor.hasRole' && requiredRoles.has(condition[1])) {
      return requiresCurrentActor(yes, { field, requiredRoles });
    }
    return requiresCurrentActor(yes, { field, requiredRoles }) && requiresCurrentActor(no, { field, requiredRoles });
  }
  return false;
}

function userSpecified(text, sources) {
  if (!text || typeof text !== 'string') return false;
  return sources.some(source => typeof source?.text === 'string' && source.text.includes(text)
    && /标题|文案|命名|名称|名叫|叫做|叫作|写成|显示为|取名|(?:title|label|wording|call it|name it)/iu.test(source.text));
}

function neutralize(text, sources, action = false) {
  if (typeof text !== 'string' || userSpecified(text, sources)) return text;
  return text.replace(/(?:我|本人|自己)(?:创建|发布|提交|新增|登记|录入|发起|上传|拥有|负责|参与|处理|预约|购买|申请|填写|保存)的/gu, action ? '' : '可见的')
    .replace(/(?:我|本人|自己)的/gu, action ? '' : '可见')
    .replace(/\s+(?:created|submitted|posted|published|owned|assigned)\s+(?:by|to)\s+me\b/giu, action ? '' : ' (visible)')
    .replace(/\bmy(?:\s+own)?\b/giu, match => action ? '' : /^MY/u.test(match) ? 'VISIBLE' : /^My/u.test(match) ? 'Visible' : 'visible')
    .replace(/ {2,}/gu, ' ').trim();
}

const creatorClaim = text => typeof text === 'string' && /(?:我|本人|自己)(?:创建|发布|提交|新增|登记|录入|发起|上传|填写|保存)的|\b(?:created|submitted|posted|published)\s+by\s+me\b/iu.test(text);

function addRequiredRole(roles, inherited) {
  const result = new Set(inherited);
  if (Array.isArray(roles) && roles.length === 1 && typeof roles[0] === 'string') result.add(roles[0]);
  return result;
}

function children(node) {
  return [
    ...(node.children || []), ...(node.headerActions || []), ...(node.rowActions || []),
    node.content, node.item, ...(node.items || []).map(x => x?.content), ...(node.steps || []).map(x => x?.content),
  ].filter(child => child && typeof child === 'object');
}

function containedQueries(node, out = new Set()) {
  if (['table', 'repeat', 'tree', 'metric', 'chart', 'workflow'].includes(node.type) && node.query) out.add(node.query);
  for (const child of children(node)) containedQueries(child, out);
  return out;
}

/** Update only query-bound labels in an already-cloned P; never change business data or bindings. */
export function alignPresentationQueryScope(contract, presentation) {
  const queries = new Map((contract?.queries || []).map(query => [query.id, query]));
  const commands = new Map((contract?.commands || []).map(command => [command.id, command]));
  const sources = Array.isArray(contract?.sources) ? contract.sources : [];
  const personal = (id, roles, text) => {
    const query = queries.get(id);
    return query ? requiresCurrentActor(query.where, { requiredRoles: roles, ...(creatorClaim(text) && { field: '_createdBy' }) }) : true;
  };

  function visit(node, inheritedRoles) {
    if (!node || typeof node !== 'object') return;
    const roles = addRequiredRole(node.visibleTo, inheritedRoles);
    if (node.type === 'card' && node.title) {
      const ids = [...containedQueries(node)];
      if (ids.length === 1 && !personal(ids[0], roles, node.title)) node.title = neutralize(node.title, sources);
    }
    if (['table', 'repeat', 'tree', 'metric', 'chart', 'workflow'].includes(node.type) && node.query) {
      for (const key of ['title', 'label', 'emptyText']) if (typeof node[key] === 'string' && !personal(node.query, roles, node[key])) node[key] = neutralize(node[key], sources);
    }
    if (node.type === 'table' && node.query && Array.isArray(node.rowActions)) {
      for (const action of node.rowActions) {
        const command = commands.get(action?.command);
        const label = action?.label;
        const actorOptions = { requiredRoles: roles, ...(creatorClaim(label) && { field: '_createdBy' }) };
        if (command && typeof label === 'string' && !personal(node.query, roles, label)
          && !requiresCurrentActor(command.guard, actorOptions)) {
          action.label = neutralize(action.label, sources, true);
        }
      }
    }
    for (const child of children(node)) visit(child, roles);
  }
  for (const view of presentation?.views || []) {
    const roles = addRequiredRole(view.roles, new Set());
    const ids = view.root ? [...containedQueries(view.root)] : [];
    if (ids.length === 1 && !personal(ids[0], roles, view.title) && typeof view.title === 'string') view.title = neutralize(view.title, sources);
    visit(view.root, roles);
  }
  return presentation;
}

/** Commands with a necessary creator guard can prove ownership of capability-listed IDs. */
export function creatorRestrictedCommands(contract) {
  return (contract?.commands || []).filter(command => command.target?.entity
    && requiresCurrentActor(command.guard, { field: '_createdBy' })).map(command => command.id);
}

export function alignQueryLabels(contract, labels) {
  const next = structuredClone(labels || {});
  const sources = Array.isArray(contract?.sources) ? contract.sources : [];
  for (const query of contract?.queries || []) {
    const align = text => requiresCurrentActor(query.where, creatorClaim(text) ? { field: '_createdBy' } : {})
      ? text : neutralize(text, sources);
    const label = next.queries?.[query.id];
    if (typeof label === 'string') next.queries[query.id] = align(label);
    else if (label && typeof label === 'object') for (const key of ['zh', 'en', 'label']) {
      if (typeof label[key] === 'string') label[key] = align(label[key]);
    }
  }
  return next;
}
