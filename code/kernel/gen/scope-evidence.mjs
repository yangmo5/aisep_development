import { walkPresentationNode } from '../dsl/presentation.mjs';

// Resolve references against the old version only. Mentioning a dependency is
// not an instruction to modify it; uncertain references stay uncertain.
export function deriveScopeEvidence({ previous, text = '', answers = [], selection, selectedTarget, cosmetic = false } = {}) {
  const contract = previous?.contract || {};
  const result = { status: 'unknown', entities: [], commands: [], queries: [], views: [], nodes: [], styleTargets: [], removals: [], roleChanges: [], writeOperations: [], basis: [] };
  let styleTargetVerified = true;
  const sets = Object.fromEntries(['entities', 'commands', 'queries', 'views', 'nodes', 'styleTargets'].map(key => [key, new Set()]));
  const inputs = [text, ...(Array.isArray(answers) ? answers.map(answer => typeof answer === 'string' ? answer : answer?.text) : [])]
    .filter(value => typeof value === 'string' && value.trim());
  const mutation = /改|调整|变更|更改|修改|更新|新增|增加|添加|删除|移除|取消|限制|允许|禁止|不得|必须|需要|应当|至少|至多|最少|最多|仅限|可以|不能|才能|归零|启用|停用|设置|change|edit|modify|remove|delete|add|update|allow|deny|must|require|at least|at most/iu;
  const clauses = inputs.flatMap(value => value.split(/(?<=[?？])|[，,。；;！!\n]/u)).map(clause => clause.trim());
  const isInstruction = clause => clause
    && (!/[?？吗么呢]\s*$/u.test(clause)
      || /^(?:(?:请|麻烦|帮我|能不能|能否|可以|可不可以)\s*)?(?:把|将).{1,40}(?:改|调整|更新|删除|移除|增加|新增|设置)/u.test(clause))
    && !/^(?:(?:请|麻烦)\s*)?(?:请问|请教|为什么|如何|怎么|看看|查看|查询|解释|说明|what\b|how\b|why\b|explain\b)/iu.test(clause)
    && !/(?:为什么|为何|如何|怎么|是否)/u.test(clause)
    && (cosmetic || mutation.test(clause));
  const isRequest = clauses.some(isInstruction);
  const labelOf = (group, id) => {
    const value = previous?.labels?.[group]?.[id];
    return typeof value === 'string' ? value : value?.label || value?.zh || value?.en;
  };
  const targetMentioned = (name, inputClauses = clauses) => {
    if (typeof name !== 'string' || !name.trim()) return false;
    const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    const first = new RegExp(`^(?:请|麻烦|只|仅|需要|\\s)*(?:调整|修改|更新|更改|变更|删除|移除|增加|新增|设置|change|edit|modify|remove|delete|add|update)(?:把|将|the|to|整个|该|\\s)*(?:查询|命令|实体|对象|query|command|entity)?\\s*${escaped}(?:\\b|(?=[^a-z0-9_])|$)`, 'iu');
    const objectFirst = new RegExp(`^(?:请|麻烦|只|仅|\\s)*(?:把|将)\\s*${escaped}.{0,24}(?:改|调整|更新|删除|移除|新增|增加|设置|限制|允许|禁止)`, 'iu');
    const later = new RegExp(`^${escaped}(?:的|里|中|上|下|\\s|[a-z0-9_]){0,16}(?:改|调整|更新|删除|移除|新增|增加|设置|限制|允许|禁止|change|edit|remove|delete|update)`, 'iu');
    return inputClauses.some(clause => {
      if (!isInstruction(clause)) return false;
      const part = clause.trim().replace(/^(?:同时|并且|并|完成后|成功后|之后|然后|接着|随后|also\b|then\b)\s*/iu, '');
      return !/^(?:不|别|无需|不要|保持|保留|not\b|keep\b)/iu.test(part) && (first.test(part) || objectFirst.test(part) || later.test(part));
    });
  };
  const wholePageRestyle = /(?:整页|整站|全站|全局|整体|整个页面|整个应用|所有页面|导航风格|整体风格|主题风格).{0,10}(?:重设|重排|重做|换|改|切换|调整|统一|设计)|(?:重设|更换|切换|换一套|改用).{0,8}(?:整页|整体|全局|全站)(?:风格|主题|配色|外观|视觉|布局|导航)|\b(?:redesign|restyle|change|switch|update)\s+(?:the\s+)?(?:whole|entire|overall|global|app)\s+(?:page|app|site|theme|style|layout|shell|navigation)\b/iu;
  const preservesShell = /(?:不要|不必|不用|无需|别|保持|保留|不改|keep\b|preserve\b|do not\b|don't\b).{0,12}(?:风格|主题|配色|导航|外壳|壳层|整体|shell\b|theme\b|style\b|navigation\b)/iu;
  const explicitWholePageRestyle = cosmetic && clauses.some(clause =>
    isInstruction(clause) && wholePageRestyle.test(clause) && !preservesShell.test(clause));
  const selectedReference = /这个|这项|这处|这里|该按钮|当前选中|选中的|它|\bthis\b|\bselected\b|\bit\b/iu;
  const preservesSelection = clause => /(?:不要|不必|不用|无需|别|保持|保留|不改|keep\b|preserve\b|do not\b|don't\b|leave\b).{0,16}(?:这个|这项|这处|这里|该按钮|选中|它|\bthis\b|\bselected\b|\bit\b)|(?:这个|这项|这处|这里|该按钮|选中|它|\bthis\b|\bselected\b|\bit\b).{0,16}(?:不变|不改|不用改|保持|保留|unchanged)/iu.test(clause);
  let hasUnresolvedNamed = false;
  const selectionApplies = () => clauses.some(clause => isInstruction(clause) && selectedReference.test(clause) && !preservesSelection(clause) && mutation.test(clause))
    || (!result.basis.some(item => item.kind === 'named') && !hasUnresolvedNamed
      && !clauses.some(clause => selectedReference.test(clause) && preservesSelection(clause)));
  const target = typeof selectedTarget?.target === 'string' ? selectedTarget.target : '';
  const baseId = target.split('::')[0];
  let selectedView;
  let selectedNode;
  for (const view of previous?.presentation?.views || []) {
    if (baseId === `view.${view.id}`) selectedView = view;
    walkPresentationNode(view.root, node => {
      if (node.id === baseId) { selectedView = view; selectedNode = node; }
    });
  }
  if (isRequest && !cosmetic) {
    const names = new Map();
    const candidates = [];
    for (const group of ['entities', 'commands', 'queries']) {
      for (const item of contract[group] || []) {
        for (const name of [item.id, labelOf(group, item.id)]) {
          if (typeof name === 'string' && name.trim()) candidates.push({ group, id: item.id, name: name.trim() });
        }
      }
    }
    for (const clause of clauses) {
      const matched = candidates.filter(candidate => targetMentioned(candidate.name, [clause]));
      for (const candidate of matched) {
        const key = candidate.name.toLowerCase();
        if (matched.some(other => other.name.length > candidate.name.length && other.name.toLowerCase().startsWith(key))) continue;
        if (!names.has(key)) names.set(key, []);
        const existing = names.get(key).find(item => item.group === candidate.group && item.id === candidate.id);
        if (existing) existing.clauses.push(clause);
        else names.get(key).push({ ...candidate, clauses: [clause] });
      }
    }
    const selectedKeys = new Set([
      ...(selection?.entity ? [`entities:${selection.entity}`] : []),
      ...['entities', 'commands', 'queries'].flatMap(group => {
        const id = selectedNode?.[group === 'entities' ? 'entity' : group === 'commands' ? 'command' : 'query'];
        return id ? [`${group}:${id}`] : [];
      }),
    ]);
    const addNamed = ({ group, id, name, clauses: directClauses }) => {
      sets[group].add(id);
      result.basis.push({ kind: 'named', group, id });
      const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
      const noun = { entities: '实体|对象|entity', commands: '命令|动作|command', queries: '查询|query' }[group];
      const removal = new RegExp(`^(?:请|麻烦|\\s)*(?:删除|移除|delete|remove)\\s*(?:(?:整个|该|the|entire)\\s*)?(?:${noun})\\s*${escaped}\\s*[?？]?$`, 'iu');
      if (directClauses.includes(clauses.at(-1)) && isInstruction(clauses.at(-1)) && removal.test(clauses.at(-1))) {
        const kind = { entities: 'entity', commands: 'command', queries: 'query' }[group];
        const key = `${kind}:${id}`;
        if (!result.removals.includes(key)) result.removals.push(key);
      }
      if (group === 'entities') {
        const update = new RegExp(`^(?:同时|并且|并|完成后|成功后|之后|然后|接着|随后|also|then)?\\s*(?:请|麻烦)?\\s*(?:更新|update)\\s*(?:(?:实体|对象|entity)\\s*)?${escaped}\\s*$`, 'iu');
        if (directClauses.includes(clauses.at(-1)) && update.test(clauses.at(-1))
          && !result.writeOperations.some(item => item.entity === id && item.op === 'update')) {
          result.writeOperations.push({ entity: id, op: 'update' });
        }
      }
      if (group === 'commands' || group === 'queries') {
        const roleNames = (contract.roles || []).flatMap(role => [role, labelOf('roles', role)]
          .filter(alias => typeof alias === 'string' && alias.trim()).map(alias => ({ role, alias: alias.trim() })));
        // Only the latest explicit, narrowly phrased role decision can supply
        // evidence; earlier or indirect wording remains unresolved.
        for (const clause of directClauses.filter(value => value === clauses.at(-1))) {
          const matches = roleNames.flatMap(({ role, alias }) => {
            const literal = alias.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
            const action = group === 'queries' ? '查看|访问|读取|read|view|access' : '执行|操作|execute|operate';
            const signal = new RegExp(`^(?:同时|并且|并|also|then)?\\s*(?:请|麻烦)?\\s*(?:修改|调整|更改|变更|change|edit|modify|update)\\s*(?:(?:查询|命令|query|command)\\s*)?${escaped}\\s*(不要允许|不能允许|不应该允许|不应允许|不该允许|不可允许|不得允许|不再允许|不允许|禁止|撤销|do not allow|don't allow|should not allow|must not allow|cannot allow|not allow|deny|remove|允许|授权|allow|permit)\\s*${literal}\\s*(?:${action})\\s*$`, 'iu').exec(clause);
            return signal ? [{ role, alias, signal: signal[1] }] : [];
          });
          for (const match of matches) {
            if (matches.some(other => other.alias.length > match.alias.length && other.alias.toLowerCase().startsWith(match.alias.toLowerCase()))) continue;
            if (matches.some(other => other.alias.toLowerCase() === match.alias.toLowerCase() && other.role !== match.role)) continue;
            const change = /^(?:不|禁止|撤销|do not|don't|should not|must not|cannot|not|deny|remove)/iu.test(match.signal) ? 'removed' : 'added';
            const key = `${group === 'queries' ? 'query' : 'command'}:${id}`;
            const at = result.roleChanges.findIndex(item => item.key === key && item.role === match.role);
            if (at < 0) result.roleChanges.push({ key, role: match.role, change });
            else result.roleChanges[at].change = change;
          }
        }
      }
    };
    for (const candidates of names.values()) if (candidates.length === 1) addNamed(candidates[0]);
    for (const candidates of names.values()) {
      if (candidates.length < 2) continue;
      const selected = candidates.filter(candidate => selectedKeys.has(`${candidate.group}:${candidate.id}`));
      if (selected.length === 1 && selectionApplies()) addNamed(selected[0]);
      else {
        hasUnresolvedNamed = true;
        (result.ambiguousTargets ||= []).push(candidates.map(({ group, id }) => ({ group, id, label: labelOf(group, id) || id })));
        result.ambiguityDiagnostic = '存在多个同名目标，请先重新选择要修改的具体对象或规则。';
      }
    }
    if ((selectionApplies() || sets.entities.has(selection?.entity)) && (contract.entities || []).some(item => item.id === selection?.entity)) {
      sets.entities.add(selection.entity);
      result.basis.push({ kind: 'selection', group: 'entities', id: selection.entity });
    }
  }
  if (isRequest && target) {
    const matchesNamedTarget = selectedNode && (sets.commands.has(selectedNode.command) || sets.queries.has(selectedNode.query) || sets.entities.has(selectedNode.entity));
    if ((selectionApplies() || matchesNamedTarget) && (baseId === 'app' || selectedView)) {
      if (selectedView) sets.views.add(selectedView.id);
      if (selectedNode) sets.nodes.add(selectedNode.id);
      if (cosmetic) {
        sets.styleTargets.add(target);
        if (baseId === 'app') result.allowShellChange = true;
        const part = target.includes('::') ? target.slice(target.indexOf('::') + 2) : '';
        const knownParts = { metric: ['label', 'value'], progress: ['label', 'value', 'bar'], form: ['submit'] };
        styleTargetVerified = !part || (baseId === 'app' && part === 'shell')
          || (selectedView && !selectedNode && ['title', 'header'].includes(part))
          || Boolean(selectedNode && knownParts[selectedNode.type]?.includes(part));
        if (!styleTargetVerified) result.styleTargetDiagnostic = 'The selected node exists, but its rendered part has not been independently verified.';
      } else if (selectedNode) {
        if ((contract.commands || []).some(c => c.id === selectedNode.command)) sets.commands.add(selectedNode.command);
        if ((contract.queries || []).some(q => q.id === selectedNode.query)) sets.queries.add(selectedNode.query);
        if ((contract.entities || []).some(e => e.id === selectedNode.entity)) sets.entities.add(selectedNode.entity);
      }
      result.basis.push({ kind: 'selected-target', target, ...(selectedView && { view: selectedView.id }) });
    }
  }
  if (explicitWholePageRestyle) {
    result.allowShellChange = true;
    result.basis.push({ kind: 'whole-page-restyle' });
  }
  for (const [key, values] of Object.entries(sets)) result[key] = [...values];
  if (result.basis.length && !hasUnresolvedNamed && styleTargetVerified && (cosmetic || result.entities.length || result.commands.length || result.queries.length)) result.status = 'known';
  return result;
}
