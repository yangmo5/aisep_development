import {sourceBatch,authorizationMatches,localBuildReady} from './review-scope.js';
import {trialCaption} from '../studio/trial-caption.js';
import {createReleaseReviewDraft} from './requirements-release-draft.js';

import {printExpression} from './dsl-format.js';

// Summarize what the actual predicate says. Show the original expression in
// details when any term is unfamiliar. A partial paraphrase can broaden access.
export function describeRowScope(entry,state,locale='en',listedParent=null) {
  const tr=(cn,en)=>locale==='zh-CN'?cn:en;
  const lookup=id=>state.names?.[id]?trialCaption(state.names[id],{locale}):null;
  const id=entry.basis?.operationId??entry.operationId??entry.id;
  const parent='query.work.q0',parentName=lookup(parent);
  const isLinked=/^query\.work\.q[1-9]\d*$/u.test(id);
  const get=(e,variable,field)=>e?.op==='get'&&e.record?.op==='variable'&&e.record.name===variable&&e.fieldId===field;
  const eq=(e,v,f)=>e.op==='compare'&&e.operator==='eq'&&get(e.left,v,f);
  const yes=e=>e?.op==='literal'&&e.value===true;
  const no=e=>e?.op==='literal'&&e.value===false;
  // Fold constant predicates before deciding if a nested group needs parentheses.
  function simplify(e){
    if(e?.op==='not'){
      const arg=simplify(e.arg);
      return yes(arg)||no(arg)?{op:'literal',value:no(arg)}:{...e,arg};
    }
    if(e?.op!=='all'&&e?.op!=='any')return e;
    if(!Array.isArray(e.args))return null;
    const and=e.op==='all';
    const terms=e.args.map(simplify);
    if(terms.some(and?no:yes))return {op:'literal',value:!and};
    const args=terms.filter(t=>!(and?yes(t):no(t))).flatMap(t=>t?.op===e.op?t.args:[t]);
    return !args.length?{op:'literal',value:and}:args.length===1?args[0]:{op:e.op,args};
  }
  function group(items,variable,query){
    return render(simplify({op:'all',args:items}),variable,query);
  }
  function render(e,variable,query,valuePosition=false){
    if(!e)return null;
    if(e.op==='all'||e.op==='any'){
      const parts=e.args.map(t=>{
        const term=render(t,variable,query);
        return term&&(t.op==='all'||t.op==='any')?tr(`（${term}）`,`(${term})`):term;
      });
      if(parts.some(p=>!p))return null;
      return parts.join(e.op==='all'?tr('，且',' and '):tr('，或',' or '));
    }
    if(e.op==='literal'){
      if(yes(e))return valuePosition?tr('是','Yes'):tr('全部记录','All records');
      if(no(e))return valuePosition?tr('否','No'):tr('没有可见记录','No visible records');
      return typeof e.value==='string'?tr(`「${e.value}」`,`“${e.value}”`):typeof e.value==='number'?String(e.value):null;
    }
    if(e.op==='hasRole')return lookup(e.roleId)?tr(`查看者是${lookup(e.roleId)}`,`You are a ${lookup(e.roleId)}`):null;
    if(e.op==='field')return lookup(e.id);
    if(e.op==='actorId')return tr('本人','You');
    if(e.op==='get'&&get(e,variable,e.fieldId))return lookup(`${query}.${e.fieldId}`);
    if(e.op==='not'){
      if(e.arg?.op==='get'&&get(e.arg,variable,e.arg.fieldId)&&/^(?:已删除|deleted)$/iu.test(state.names?.[`${query}.${e.arg.fieldId}`]??''))return tr('未删除','Not deleted');
      const part=render(e.arg,variable,query);return part?tr(`不满足（${part}）`,`Not (${part})`):null;
    }
    if(e.op==='compare'){
      if(eq(e,variable,'author')&&e.right?.op==='actorId'&&/^query\.work\.q\d+$/u.test(query))return tr('由本人创建','Created by you');
      if(isLinked&&variable==='row'&&eq(e,'row','parentId')&&e.right?.op==='field'&&e.right.id===id+'.parentId'&&parentName)return tr(`仅限所选${parentName}`,`Only for the selected ${parentName}`);
      const symbol={eq:'=',ne:'≠',gt:'>',gte:'≥',lt:'<',lte:'≤'}[e.operator];
      const l=render(e.left,variable,query,true),r=render(e.right,variable,query,true);
      return l&&symbol&&r?`${l} ${symbol} ${r}`:null;
    }
    if(e.op==='some'&&isLinked&&variable==='row'&&e.as!=='row'&&parentName&&e.collection?.op==='field'&&e.collection.id==='field.work.rows0'&&e.predicate?.op==='all'){
      const [link,...other]=e.predicate.args;
      if(link&&eq(link,e.as,'id')&&get(link.right,'row','parentId')){
        if(!other.length)return tr(`关联的${parentName}存在`,`The related ${parentName} exists`);
        const terms=group(other,e.as,parent);
        if(terms===tr('未删除','Not deleted'))return tr(`对应的${parentName}未删除`,`The related ${parentName} has not been deleted`);
        if(terms)return tr(`关联的${parentName}满足（${terms}）`,`The related ${parentName} meets (${terms})`);
      }
    }
    return null;
  }
  // A concise reference is safe only when the parent is displayed in this
  // review and *all* child tests are the same parent's visibility conditions.
  if(entry.removalChange&&isLinked&&parentName&&listedParent?.basis?.operationId===parent&&
      entry.basis.roleIds.every(role=>listedParent.basis.roleIds.includes(role))&&yes(listedParent.predicate)&&
      eq(entry.predicate,'row','parentId')&&entry.predicate.right?.op==='field'&&entry.predicate.right.id===id+'.parentId'){
    const joins=entry.visibility?.args??[],parts=[];
    const valid=joins.length&&entry.visibility.op==='all'&&joins.every(group=>{
      const e=simplify(group),[link,...tests]=e?.predicate?.args??[];
      if(e?.op!=='some'||e.as!=='parent'||e.collection?.op!=='field'||e.collection.id!=='field.work.rows0'||
        e.predicate.op!=='all'||!link||!eq(link,e.as,'id')||!get(link.right,'row','parentId'))return false;
      parts.push(...tests);return true;
    });
    const parentRule=simplify(listedParent.visibility);
    if(valid&&JSON.stringify(simplify({op:'all',args:parts}))===JSON.stringify(parentRule,(_,node)=>
        node?.op==='variable'&&node.name==='row'?{...node,name:'parent'}:node)){
      const name=trialCaption(entry.name,{locale});
      return tr(`只能查看所选${parentName}的${name}，且须能看到这条${parentName}。`,
        `Only ${name} for the selected ${parentName}, and only if that ${parentName} is visible to you.`);
    }
  }
  return group([entry.visibility,entry.predicate].filter(Boolean),'row',id);
}

export function mountRequirementsRelease({root, project, api, locale='en', capabilityLabels = {}, activeDecisions = [], context, onReviewGap, onRestored, onWorkingChanged, onReleaseChanged, onAdopted, onPrepareApplication}) {
  const tr = (cn,en) => locale === 'zh-CN' ? cn : en;
  const base = `/api/projects/${encodeURIComponent(project)}/requirement-space/releases`;
  const environmentPath = `/api/projects/${encodeURIComponent(project)}/requirement-space/application-environment`;
  const preparesApplication = typeof onPrepareApplication === 'function';
  const node = (tag, text) => { const element = document.createElement(tag); if (text) element.textContent = text; return element; };
  const button = (text, action, pendingText) => {
    const element = node('button', text);
    element.type = 'button';
    element.className = 'btn small';
    element.addEventListener('click', () => {
      if (content.contains(element)) void run(action, element, pendingText);
    });
    return element;
  };
  const primaryButton = (...args) => {
    const element = button(...args);
    element.className += ' primary';
    return element;
  };
  const status = node('p');
  status.setAttribute('role', 'status');
  const content = node('div');
  const contractArea = node('textarea');
  contractArea.rows = 10;
  contractArea.className = 'requirements-contract-input';
  contractArea.setAttribute('aria-label', 'Independent acceptance JSON');
  let state, summary, input, proposal, suggestionHash, scenarioDraft, applicationEnvironment, suggestionIssues = [], sourceRecommendations = [];
  let destroyed = false, pendingAction, queuedRefresh, advancedDetails, refreshGeneration = 0;
  let separateReview=false;
  let hostContext = context?.project === project ? context : undefined;
  function currentHostContext() {
    const working = hostContext?.working;
    return working && working.revision === state.working.revision && working.hash === state.working.hash ? hostContext : undefined;
  }
  const mountedInDocument = root.isConnected === true;
  const inactive = Symbol('inactive release review');
  const active = () => !destroyed && section.parentNode === root && (!mountedInDocument || root.isConnected);
  function current(result) {
    if (!active()) throw inactive;
    return result;
  }
  function assertCurrentRead(generation) {
    current();
    if (generation !== refreshGeneration) throw inactive;
  }
  const sameWorking = (left, right) => left?.revision === right?.revision && left?.hash === right?.hash;
  const replacementPin = selected => selected && typeof selected.sourceId === 'string' && selected.sourceId.trim()
    && typeof selected.sourceHash === 'string' && /^[0-9a-f]{64}$/.test(selected.sourceHash)
    ? {sourceId:selected.sourceId,sourceHash:selected.sourceHash} : null;
  function assertPinned(generation, working) {
    assertCurrentRead(generation);
    if (!sameWorking(state?.working, working)) throw inactive;
  }
  async function req(action, extra, working = state.working) {
    current();
    const generation = refreshGeneration;
    const result = await api(base, {method: 'POST', body: {...extra, action, workingRevision: working.revision, workingHash: working.hash}});
    assertCurrentRead(generation);
    return result;
  }
  const draft = createReleaseReviewDraft(project);
  function resetReview() {
    summary = null;
    input = null;
    proposal = null;
    suggestionHash = null;
    scenarioDraft = null;
    suggestionIssues = [];
    sourceRecommendations = [];
    applicationEnvironment = null;
  }
  function changeWorking(working) {
    if (!draft.setWorking(working)) return false;
    separateReview=draft.get('itemized')===true;
    resetReview();
    advancedDetails = null;
    contractArea.value = draft.get('contract') ?? '';
    return true;
  }
  function bindDraft(element, field, label, initialValue = '') {
    element.value = draft.get(field) ?? initialValue;
    element.addEventListener('input', () => {
      if (active() && content.contains(element)) draft.remember(field, label, element.value);
    });
  }
  contractArea.addEventListener('input', () => {
    if (active() && content.contains(contractArea)) draft.remember('contract', 'Independent acceptance JSON', contractArea.value);
  });
  function renderPreviousDraft(parent) {
    const previousDraft = draft.previous();
    if (!previousDraft?.fields?.length) return;
    const details = node('details');
    const revision = previousDraft.working?.revision;
    details.append(node('summary', revision !== undefined ? `Previous draft comparison · Revision ${revision}` : 'Previous draft comparison · Working version unavailable'));
    details.append(node('p', 'Review the current working version. These earlier inputs are retained for comparison.'));
    for (const {label, value} of previousDraft.fields) {
      details.append(node('p', label), node('pre', typeof value === 'string' ? value : JSON.stringify(value, null, 2)));
    }
    parent.append(details);
  }
  function run(task, trigger, pendingText) {
    if (!active() || pendingAction) return;
    const busyText = pendingText ?? tr('正在处理…','Processing…');
    const originalText = trigger?.textContent;
    if (trigger) trigger.disabled = true;
    if (trigger && pendingText) trigger.textContent = pendingText;
    content.inert = true;
    status.textContent = busyText;
    pendingAction = Promise.resolve().then(async () => {
      try {
        current();
        await task();
        if (active() && status.textContent === busyText) status.textContent = '';
      } catch (error) {
        if (active() && error !== inactive) {
          if(['DIRECT_RELEASE_REVIEW_BLOCKED','DIRECT_RELEASE_EXAMPLE_FAILED','DIRECT_RELEASE_BUSINESS_CONFLICT'].includes(error.code)){
            const lines=(error.diagnostics??[]).map(issue=>{
              const name=state.names?.[issue.objectId]??issue.label;
              if(issue.code==='RELEASE_BUSINESS_MISMATCH')return tr(`「${issue.label}」按需求应为 ${issue.expected}，当前为 ${issue.actual}。`,`“${issue.label}” should use ${issue.expected}, currently ${issue.actual}.`);
              if(!name)return '';
              if(issue.code==='RELEASE_EXAMPLE_MISMATCH')return tr(`「${name}」的试用结果与预期不符。`,`“${name}” did not match the expected result.`);
              if(['RELEASE_SCENARIO_COVERAGE_REQUIRED','RELEASE_PERMISSION_ALLOW_REQUIRED'].includes(issue.code))return tr(`「${name}」缺少带参与人和预期结果的成功示例。`,`“${name}” needs a successful example with a participant and expected result.`);
              return tr(`请核对「${name}」的验收条件。`,`Check the criteria for “${name}”.`);
            }).filter(Boolean);
            const technical=error.diagnostics?.length&&error.diagnostics.every(d=>d.code==='SCHEMA_INVALID');
            status.textContent=technical?tr('AISEP 无法整理这份验收草稿。试用记录已保留，无需重述需求。','AISEP could not prepare this draft. Your records are saved. No need to restate the request.'):[...new Set(lines),tr('草案尚未生成。请返回原型，在对话中补充规则或示例后再试。试用记录已保留。','Draft not created. Return to the prototype and clarify the rule or example in chat. Your trial data is intact.')].join(' ');
            const issue=error.diagnostics?.find(d=>d.restorable)??error.diagnostics?.[0];
            if(onReviewGap&&issue&&!technical&&(issue.restorable||['RELEASE_SCENARIO_COVERAGE_REQUIRED','RELEASE_PERMISSION_ALLOW_REQUIRED'].includes(issue.code))){
              const name=issue.label??state.names?.[issue.objectId]??tr('未完成的操作','the pending operation');
              const text=issue.restorable?tr(`按原需求修正「${name}」`,`Restore “${name}” to the requested rule.`):
                tr(`补充「${name}」的成功示例。由谁操作、选择哪条记录、执行后应该看到什么？`,`Add a successful example for “${name}”. Who acts, which entry do they select and what should they see?`);
              const write=node('button',tr('写入对话草稿','Add to chat draft')),pinned=state.working;
              write.type='button';write.className='btn small';
              write.addEventListener('click',()=>{
                if(!active()||pendingAction||!sameWorking(pinned,state.working))return;
                if(!onReviewGap({text,working:pinned}))status.textContent=tr('请先处理已有引用或消息，再补充示例。','Finish the current message or reference first.');
              });
              status.append(write);
            }
            status.scrollIntoView?.({block:'nearest'});
            return;
          }
          const detail = error.code === 'DIRECT_RELEASE_EXPECTATION_CONFLICT' && error.diagnostics?.[0];
          status.textContent = !detail ? error.message : [error.message, detail.trajectoryId, detail.stepId,
            `Expected ${detail.expectedStatus} / ${detail.expectedRoles?.join(', ') ?? 'automatic role'}`,
            `Observed ${detail.observedStatus} / ${detail.actorRoles.join(', ') || 'no role'}`,
            `Changed fields · ${detail.changedFields?.join(', ') || 'none'}`, ...detail.reasons].join(' · ');
        }
      } finally {
        pendingAction = null;
        if (active()) {
          content.inert = false;
          if (trigger && !content.contains(trigger) && state?.processPrototype && root.isConnected) {
            status.tabIndex=-1;
            status.focus?.({preventScroll:true});
            root.scrollIntoView?.({block:'start',behavior:'instant'});
          }
          if (trigger) trigger.disabled = false;
          if (trigger && pendingText) trigger.textContent = originalText;
        }
      }
    });
    return pendingAction;
  }
  function diagnostics(result) {
    if (result.ok) return true;
    status.textContent = (result.blockers ?? []).slice(0, 8).map(item => item.code==='REVIEW_SOURCE_CATEGORIES_PENDING'
      ?tr('验收草稿已暂停。请核对分类，或保留原分类继续。','Drafting paused. Review the suggestions or keep your current categories.')
      :item.message).join(' · ') || tr('当前范围仍有待审阅项。','Some items in the current scope still require review.');
    return false;
  }
  async function readApplicationEnvironment(generation, working) {
    assertPinned(generation, working);
    try {
      const result = await api(environmentPath, {method: 'GET'});
      assertPinned(generation, working);
      if (!sameWorking(result?.working, working)) {
        throw new Error('The working version changed while checking application preparation. Refresh the application status.');
      }
      const selected = result.selected;
      if (selected !== null && (!selected || typeof selected.sourceId !== 'string' || !selected.sourceId.trim()
        || !selected.contract || typeof selected.contract !== 'object' || Array.isArray(selected.contract))) {
        throw new Error('The application environment response is incomplete. Refresh the application status.');
      }
      applicationEnvironment = {working: {...working}, selected, update:result.update, mapping:result.mapping};
      return applicationEnvironment;
    } catch (error) {
      assertPinned(generation, working);
      applicationEnvironment = {working: {...working}, error};
      render();
      throw error;
    }
  }
  async function requireSelectedApplication(generation, working, local) {
    if (!preparesApplication) return true;
    const environment = await readApplicationEnvironment(generation, working);
    if (environment.selected && !environment.update && (!local||localBuildReady({environment,working,contract:state.contract,...local}))) return true;
    render();
    status.textContent = tr('请先核对当前版本的应用方案。','Review the application proposal for this version before building.');
    return false;
  }
  async function prepareApplication(replaces = null, fromPrototype = false) {
    const generation = refreshGeneration, working = {...state.working};
    const environment = await readApplicationEnvironment(generation, working);
    if (replaces) {
      const currentPin = replacementPin(environment.selected);
      if (!currentPin || currentPin.sourceId !== replaces.sourceId || currentPin.sourceHash !== replaces.sourceHash) {
        render();
        throw new Error('The selected application environment changed. Review its current source before preparing a replacement.');
      }
    } else if (environment.selected) { render(); return; }
    // The request identity stays attached to this deliberate attempt and is
    // retained by Conversation's existing pending-request/resume path.
    const request = {requestId: `application-environment.${crypto.randomUUID()}`, intent: 'application-environment',
      environmentContract: {expectedWorking: {revision:working.revision,hash:working.hash}, ...(fromPrototype ? {fromPrototype:true} : {}), ...(replaces ? {replaces:{...replaces}} : {})}};
    const accepted = await onPrepareApplication({projectId: project, working, request});
    assertPinned(generation, working);
    status.textContent = accepted === false ? `${replaces ? 'Application replacement' : 'Application preparation'} did not start. Try again.`
      : replaces ? tr('请核对更新后的应用方案，再决定是否采用。','Review the replacement before adopting it.')
      : tr('请核对上方的应用方案，再决定是否采用。','Review the proposed application above before adopting it.');
  }
  async function loadReleaseReview(generation = refreshGeneration) {
    let next;
    try { next = await api(base); }
    catch (error) { assertCurrentRead(generation); throw error; }
    assertCurrentRead(generation);

    const nextSuggestionHash = next.suggestion?.hash ?? null;
    const receipt = draft.reviewedAcceptanceFor(next.working);
    const saved = receipt && (receipt.suggestionHash ?? null) === nextSuggestionHash ? receipt : undefined;
    const isSameWorking = sameWorking(state?.working, next.working);
    const previousInputIsCurrent = isSameWorking && (!next.suggestion || suggestionHash === next.suggestion.hash);
    let nextInput = previousInputIsCurrent ? input : null;
    if (!nextInput && saved) {
      const {acceptance, ...body} = saved.contract;
      nextInput = {...body, ...(saved.suggestionHash ? {suggestionHash: saved.suggestionHash} : {})};
    }
    if (next.contract) nextInput = null;

    let reviewed, summaryError;
    if (nextInput) {
      try { reviewed = await req('review-summary', nextInput, next.working); }
      catch (error) { summaryError = error; }
      assertCurrentRead(generation);
    }

    if (!state && context === undefined && !hostContext) {
      hostContext = {project, working: next.working, capabilityLabels, activeDecisions};
    }
    changeWorking(next.working);
    state = next;
    if (state.suggestion && (!proposal || suggestionHash !== state.suggestion.hash)) {
      proposal = state.suggestion.contract;
      scenarioDraft = state.suggestion.evidence?.pendingScenarioReview ? state.suggestion.evidence : null;
      sourceRecommendations = state.suggestion.evidence?.sourceCorrections ?? [];
      suggestionHash = state.suggestion.hash;
      suggestionIssues = state.suggestion.evidence?.diagnostics ?? [];
      contractArea.value = (scenarioDraft ? undefined : draft.get('contract')) ?? JSON.stringify(proposal, null, 2);
    }
    if (saved) {
      proposal = structuredClone(saved.contract);
      contractArea.value = draft.get('contract') ?? JSON.stringify(proposal, null, 2);
    }
    input = nextInput;
    updateSummary(reviewed);
    let environmentError;
    if (preparesApplication && state.contract) {
      try { await readApplicationEnvironment(generation, {...state.working}); }
      catch (error) { assertCurrentRead(generation); environmentError = error; }
    } else applicationEnvironment = null;
    render();
    onWorkingChanged?.(state.working);
    assertCurrentRead(generation);
    onReleaseChanged?.(state.working, state.versions.find(version => version.confirmation.workingRevision === state.working.revision &&
      version.confirmation.workingHash === state.working.hash) ?? null);
    if (summaryError) throw summaryError;
    if (environmentError) throw environmentError;
    // Reading or revisiting the current prototype must never start an AI suggestion.
    // Only the explicit drafting actions in render() may call prepareProposal().
  }
  function refresh(nextContext) {
    if (!active()) return Promise.resolve();
    if (nextContext !== undefined) hostContext = nextContext?.project === project ? nextContext : undefined;
    const generation = ++refreshGeneration;
    if (!pendingAction) return run(() => loadReleaseReview(generation));
    // Wait for in-flight writes before reading their receipts or replacing their controls.
    queuedRefresh ??= pendingAction.then(() => {
      queuedRefresh = null;
      return pendingAction ? refresh() : run(() => loadReleaseReview());
    });
    return queuedRefresh;
  }
  function updateSummary(reviewed) {
    summary = null;
    if (!reviewed) return;
    if (!reviewed.ok && scenarioDraft && reviewed.blockers?.some(item => ['SEMANTIC_MAPPING_OBSERVATION_UNKNOWN','RELEASE_SCENARIO_REPLAY_FAILED'].includes(item.code))) {
      suggestionIssues = reviewed.blockers;
    }
    if (diagnostics(reviewed)) summary = reviewed;
  }
  async function readSummary() {
    const generation = refreshGeneration;
    let reviewed, summaryError;
    try { reviewed = await req('review-summary', input); }
    catch (error) { summaryError = error; }
    assertCurrentRead(generation);
    updateSummary(reviewed);
    render();
    if (summaryError) throw summaryError;
    // No source dispositions or policy choices exist in this scope. Replaying
    // independently without a reviewed[] payload records no human acceptance.
    if (summary && !summary.sources.length && !summary.expectations?.rows.some(row => row.reviewable) && summary.access?.ok &&
        summary.access.entries.every(entry => entry.status === 'confirmed')) {
      const working = {...state.working};
      const captured = await req('capture-review', input, working);
      assertPinned(generation, working);
      if (diagnostics(captured)) {
        summary = null;
        input = null;
        await loadReleaseReview(generation);
      }
    }
    return Boolean(summary);
  }
  async function prepareLocalReview() {
    const generation = refreshGeneration;
    const result = await req('suggest-process-review');
    if (!diagnostics(result)) return;
    await loadReleaseReview(generation);
  }
  async function prepareProposal(generation = refreshGeneration) {
    const working = {...state.working};
    const result = await req('suggest-review', undefined, working);
    assertPinned(generation, working);
    if (!result.contract) {
      sourceRecommendations = result.sourceCorrections ?? sourceRecommendations;
      suggestionIssues = result.blockers ?? [];
      render();
      if(!sourceRecommendations.length || suggestionIssues.some(item=>item.code!=='REVIEW_SOURCE_CATEGORIES_PENDING'))diagnostics(result);
      return;
    }
    proposal = result.contract;
    suggestionHash = result.suggestion?.hash;
    sourceRecommendations = [];
    suggestionIssues = result.ok ? [] : result.blockers ?? [];
    summary = null;
    input = null;
    contractArea.value = draft.get('contract') ?? JSON.stringify(proposal, null, 2);
    render();
    if (result.ok) status.textContent = tr('请核对范围和验收条件后再保存。','Review the proposed scope and acceptance before saving your review.');
    else diagnostics(result);
  }
  function releaseMatchesWorking(version) {
    return !version.needsReview && version.confirmation.workingRevision === state.working.revision &&
      version.confirmation.workingHash === state.working.hash && state.contract &&
      version.scope.rootCapabilityIds.length === state.contract.capabilityIds.length &&
      version.scope.rootCapabilityIds.every(id => state.contract.capabilityIds.includes(id));
  }
  function fixedRelease() {
    return state.versions.find(releaseMatchesWorking);
  }
  async function adoptRelease(release, generation = refreshGeneration, working = {...state.working}, local) {
    assertPinned(generation, working);
    if (!await requireSelectedApplication(generation, working, local)) return;
    const data = await api(`${base}/${encodeURIComponent(release.confirmation.id)}/adopt`, {
      method: 'POST', body: {releaseHash: release.hash, workingRevision: working.revision, workingHash: working.hash, confirmed: true},
    });
    assertPinned(generation, working);
    if (!diagnostics(data)) return;
    status.textContent = `Prepared ${data.tasks} development tasks.`;
    if (data.adopted === true) await onAdopted?.({...data, projectId: project, working, release});
  }
  async function confirmAndAdopt(local) {
    const generation = refreshGeneration, working = {...state.working};
    if (!await requireSelectedApplication(generation, working, local)) return;
    const result = await req('confirm', {requestId: crypto.randomUUID(), confirmed: true,
      capabilityIds: [...state.contract.capabilityIds], contractHash: state.contract.hash}, working);
    assertPinned(generation, working);
    if (!diagnostics(result)) return;
    await loadReleaseReview(generation);
    assertPinned(generation, working);
    const release = state.versions.find(version => version.confirmation.id === result.confirmation.id && version.hash === result.hash);
    if (!release || !releaseMatchesWorking(release)) {
      throw new Error('The confirmed specification changed. Review the current release before generating.');
    }
    await adoptRelease(release, generation, working, local);
  }
  async function showSummary(contract = proposal) {
    if (scenarioDraft && !state.scenarioConditions) {
      const saved = current(await req('set-acceptance', {acceptance: proposal.acceptance, reviewedAcceptance: true, suggestionHash, saveScenarioDraft: true}));
      if (!diagnostics(saved)) return;
      await loadReleaseReview();
      current();
      status.textContent = tr('验收草稿已保存。请审阅场景适用条件。','Acceptance draft saved. Review the scenario applicability policies.');
      return;
    }
    if (scenarioDraft && !state.scenarioConditions?.confirmed) return;
    const {acceptance, ...body} = contract;
    const contractText = JSON.stringify(contract, null, 2);
    if (contract !== proposal || draft.get('contract') === undefined) contractArea.value = contractText;
    if (acceptance?.length && !scenarioDraft) {
      const reviewedSuggestionHash = suggestionHash;
      const checked = current(await req('set-acceptance', {acceptance, reviewedAcceptance: true, ...(suggestionHash ? {suggestionHash} : {})}));
      if (!diagnostics(checked)) return;
      if (changeWorking(checked.working)) {
        proposal = contract;
        suggestionHash = reviewedSuggestionHash;
        contractArea.value = contractText;
      }
      state.working = checked.working;
      draft.saveReviewedAcceptance(contract, reviewedSuggestionHash);
      onWorkingChanged?.(state.working);
      current();
    }
    input = scenarioDraft ? {suggestionHash} : {...body, ...(suggestionHash ? {suggestionHash} : {})};
    await readSummary();
  }
  function loadConditionalDraft(result) {
    scenarioDraft = result;
    proposal = result.contract;
    suggestionHash = result.suggestion.hash;
    sourceRecommendations = [];
    suggestionIssues = [];
    summary = null;
    input = null;
    delete state.scenarioConditions;
    contractArea.value = JSON.stringify(proposal, null, 2);
    render();
    status.textContent = 'Review the new scenarios, existing scenario policies and technical corrections.';
  }
  const caption = value => value == null ? value : trialCaption(value,{locale});
  const label = id => caption(state.names?.[id]) ?? id;
  const capabilityLabel = capability => caption(state.names?.[capability.id.replace(/^capability\./u,'')]) ?? currentHostContext()?.capabilityLabels?.[capability.id] ??
    capability.title ?? capability.name ?? label(capability.targetId ?? capability.id);
  // Only describe bindings already validated by the live trial. The summary never
  // supplies an acceptance condition, selected scope, or a user confirmation.
  function processChecks(){
    const details=node('details');details.dataset.testid='process-checks';
    const title=node('summary',tr('用模拟数据检查业务规则','Check business rules with samples'));
    const dialog=node('dialog');dialog.className='studio-process-report';dialog.dataset.testid='process-report';
    dialog.setAttribute('aria-label',tr('业务检查','Business checks'));
    const header=node('header'),heading=node('h2',tr('业务检查','Business checks'));
    const close=node('button',tr('返回核对','Back to review'));close.className='btn small';close.type='button';
    close.onclick=()=>dialog.close();
    dialog.onclose=()=>{details.open=false;title.focus({preventScroll:true});};
    header.append(heading,close);
    const body=node('div');body.setAttribute('aria-live','polite');
    dialog.append(header,body);details.append(title,dialog);
    const working=state.working;
    let started=false;
    details.addEventListener('toggle',async()=>{
      if(!details.open || !details.isConnected)return;
      if(!dialog.open)dialog.showModal();
      if(started)return;
      started=true;body.textContent=tr('正在初始数据副本上执行…','Running on a copy of initial data…');
      try{
        const result=await api(`/api/projects/${encodeURIComponent(project)}/requirement-space/trials?checks=process`);
        if(!details.isConnected)return;
        if(!sameWorking(result.working,working) || !sameWorking(state.working,working))throw Error('stale');
        const table=node('table');table.dataset.testid='process-results';
        const row=table.createTHead().insertRow();
        for(const text of [tr('检查项','Check'),tr('预期','Expected'),tr('实际','Observed'),tr('结果','Result')])row.append(node('th',text));
        const list=table.createTBody();
        const pretty=value=>{
          const words={allowed:tr('允许','Allowed'),denied:tr('拒绝','Denied'),blocked:tr('无法执行','Blocked'),true:tr('是','Yes'),false:tr('否','No')};
          if(!Array.isArray(value))return Object.hasOwn(words,value)?words[value]:String(value??'—');
          const [status,unchanged,same]=value;
          if(!['allowed','denied'].includes(status))return value.join(' / ');
          return [words[status],unchanged?tr('数据不变','Unchanged'):tr('数据改变','Changed'),
            same===undefined?'':same?tr('原结果','Same result'):tr('结果不同','New result')].filter(Boolean).join(' · ');
        };
        let passed=0;
        for(const check of result.checks.slice().sort((a,b)=>Number(a.passed)-Number(b.passed))){
          const line=list.insertRow();line.dataset.result=check.passed?'pass':'mismatch';
          if(check.passed)passed++;
          const label=line.insertCell();label.append(node('span',tr(...check.label)));
          if(check.practice){
            const {id,version,title}=check.practice;
            const ref=node('small',tr(...title)+' · '+version);ref.dataset.practice=id;label.append(ref);
          }
          line.insertCell().textContent=pretty(check.expected);line.insertCell().textContent=pretty(check.actual);
          line.insertCell().append(node('span',check.passed?tr('通过','Pass'):tr('有偏差','Mismatch')));
        }
        title.textContent=tr(`业务检查 · ${passed} / ${result.checks.length} 通过`,`Business checks · ${passed} / ${result.checks.length} passed`);
        heading.textContent=title.textContent;
        const revision=working.revision;
        const note=node('p',tr(`第 ${revision} 版 · 使用单独的模拟数据演练。试用记录不变，结果供你核对。`,
          `Revision ${revision} · These checks run on separate examples and leave your trial records unchanged.`));
        const scroll=node('div');scroll.className='process-table';scroll.tabIndex=0;scroll.setAttribute('aria-label',heading.textContent);
        scroll.append(table);body.replaceChildren(note,scroll);
      }catch{
        started=false;
        body.textContent=tr('暂时无法完成检查，请刷新当前工作版后重试。','Refresh the current draft and retry these checks.');
      }
    });
    return details;
  }
  function renderPrototypeFlow(parent) {
    const {collection:plan,recordFlow,activity,practices=[],businessVersion,visibility=[],linkedReview} = currentHostContext() ?? {};
    const panel = node('div');
    panel.className = 'studio-flow-summary';
    panel.dataset.testid = 'prototype-flow';
    panel.append(node('strong',businessVersion?tr(`试用原型 · ${businessVersion}`,`Prototype · ${businessVersion}`):tr('当前试用原型','Current prototype')));
    const rows = node('dl');
    const add = (label, value) => rows.append(node('dt', label), node('dd', value));
    if (plan) {
      const fields = plan.fields.map(field => {
        const rules = [field.required ? tr('必填','required') : tr('选填','optional')];
        if (field.kind === 'text' && Number.isInteger(field.max)) rules.push(tr(`最多 ${field.max} 字`, `up to ${field.max} characters`));
        return `${field.label} (${rules.join(tr('，', ', '))})`;
      });
      add(tr('录入','Enter'), fields.join(tr('、', ', ')));
      if (plan.calculation) add(tr('计算','Calculate'), `${plan.calculation.label} = ${plan.calculation.display}`);
      if (plan.states.length) {
        const names = plan.states.join(tr('、', ', '));
        add(tr('状态','Status'), tr(`新增时为「${plan.states[0]}」，可在${names}之间自由切换。`,
          `Starts at “${plan.states[0]}”. Switch freely between ${names}.`));
      }
      const actions = [tr('新增','Add'), ...(plan.edit ? [tr('编辑','Edit')] : []), ...(plan.remove ? [tr('删除','Delete')] : [])];
      add(tr('操作','Actions'), actions.join(tr('、', ', ')));
      if(plan.drag===false)add(tr('移卡','Moving cards'),tr('按你的要求仅使用状态选择，不可拖动','Use the status selector only, as requested. Dragging is off.'));
    } else if (activity) {
      const {measure:m,reminder:r,basis,excluded}=activity;
      const source=(key,v)=>`${v} (${basis[key]?tr('原文有此值','in request'):tr('试用建议','suggested')})`;
      if(m){
        const unit=tr(m.unit.zh,m.unit.en);
        add(tr('录入依据','Entry request'),m.quote);
        if(activity.suggestedAggregate)add(tr('旧版计量待核对','Review legacy measure'),tr(
          `暂按原始值预览（${unit}），保留原记录和原设置。`,`Previewing original values in ${unit}. Saved entries and settings are unchanged.`));
        else if(m.aggregate==='observations')add(tr('原始观测','Observations'),tr(
          `逐笔保留同日观测值（${unit}），缺测留空，零值照常显示。`,`Keep each reading in ${unit}, including multiple readings on one day. Leave missing values blank and show zeroes.`));
        else if(m.aggregate==='meter-delta')add(tr('累计读数','Cumulative readings'),tr(
          `每块表的首笔读数作为基线。相邻两天同一时刻的读数差计为日用量（${unit}），跨日缺测或时刻不同只显示区间用量，读数回拨需核对。`,
          `The first reading sets each meter’s baseline. Daily usage in ${unit} is the change at the same time on consecutive days. Gaps or different times show interval usage. Check decreases before continuing.`));
        else add(tr('按本地日期合计','Sum by local day'),source('quick',tr(`快捷记录 ${m.quick} ${unit}`,`Quick entry ${m.quick} ${unit}`)));
        if(m.goal)add(tr('每日目标','Daily goal'),source('goal',`${m.goal} ${unit}`)+tr('，显示完成比例和剩余量。',', show progress and remaining.'));
        if(m.days)add(tr('历史','History'),source('days',tr(`含今天共 ${m.days} 天`,`${m.days} days including today`)));
      }
      if(r){
        add(tr('提醒依据','Reminder request'),r.quote);
        add(tr('自动提醒','Automatic reminder'),source('minutes',tr(`每 ${r.minutes} 分钟`,`Every ${r.minutes} min`))+tr('，开启后在打开的页面内提示。',', once enabled and while the page is open.'));
      }
      if(activity.deliveryChecks?.length)add(tr('正式应用待验证','Pending desktop verification'),activity.deliveryChecks.join(' · '));
      if(excluded.length)add(tr('明确排除','Exclusions'),excluded.join(' · '));
      add(tr('数据边界','Trial scope'),tr('试用中的偏好调整和记录保留在本项目，不会改写上述初始设置。','Trial preferences and records stay in this project. They do not change these initial defaults.'));
    } else if (linkedReview) {
      if (linkedReview.objects.length) add(tr('业务对象','Records'),linkedReview.objects.join(tr('、',', ')));
      for (const {label,text} of linkedReview.rows) add(label,text);
    } else if (visibility.length) {
      for(const {label,text} of visibility)add(label,text);
    } else if (currentHostContext()?.guide) {
      const {steps,rules,pending,excluded,check,fields}=currentHostContext().guide;
      if(pending.length)add(tr('尚未开放试用','Not available to try yet'),pending.join(tr('、',', ')));
      if(excluded.length)add(tr('本期不做','Out of scope'),excluded.join(tr('、',', ')));
      add(tr('试用流程','Try the workflow'),steps.join(' '));
      if(fields?.length){
        const optional=fields.filter(f=>f.optional).map(f=>f.label);
        if(optional.length)add(tr('选填项','Optional fields'),optional.join(tr('、',', ')));
      }
      if(rules.length)add(tr('当前试用规则','Current trial rules'),rules.join(' '));
      if(check)add(tr('回放结果','Replay'),check);
    } else if (recordFlow) {
      if (recordFlow.scope) add(tr('业务规则','Rules'),recordFlow.scope);
      add(tr('发起','Start'),recordFlow.start);
      for (const link of recordFlow.transitions) add(link.when,link.action);
      add(tr('当前可见','Visible to this role'),recordFlow.visible.join(tr('、',', ')));
    } else {
      const names = state.capabilities.map(capabilityLabel).filter(Boolean);
      if (names.length) add(tr('功能','Features'), names.join(tr('、', ', ')));
    }
    if (rows.children.length) panel.append(rows);
    if (linkedReview) panel.append(node('p',tr('试用记录留在原型。确认后才开始生成应用。',
      'Trial data stays in the prototype. The build starts only after you confirm.')));
    else panel.append(node('p', tr('试试正常操作和不该通过的操作，有偏差就返回原型调整。',
      'Try both valid and invalid actions. Return to the prototype to adjust the rules.')));
    if(activity?.original){
      const details=node('details');details.dataset.testid='activity-basis';
      details.append(node('summary',tr('查看完整原话','View original request')),node('blockquote',activity.original));
      panel.append(details);
    }
    if(!linkedReview&&recordFlow?.shared)panel.append(node('p',tr('试用设定 · 参与角色共享模拟清单。正式使用前请核对可见范围。',
      'Trial setting · Roles share sample lists. Review visibility before release.')));
    if(recordFlow?.checks)panel.append(processChecks());
    if(recordFlow?.basis){
      const {original,changes,answer}=recordFlow.basis;
      const details=node('details');details.dataset.testid='process-basis';
      details.append(node('summary',tr('核对原话与当前设置','Compare the request and current settings')),
        node('strong',tr('最初需求','Original request')),node('blockquote',original));
      if(answer)details.append(node('strong',tr('补充回答','Clarification')),node('p',answer));
      if(changes.length){
        details.append(node('strong',tr('已采用的修改','Applied changes')));
        for(const item of changes)details.append(node('p',tr(`第 ${item.revision} 版 · ${item.text}`,`Revision ${item.revision} · ${item.text}`)));
      }
      details.append(node('strong',tr('当前设置 · 请留意原话未指定的部分','Current settings · Check anything left unspecified')));
      for(const line of recordFlow.settings)details.append(node('p',line));
      details.append(node('p',tr('试用记录仅保存在本项目，不会带入正式应用。',
        'Trial records stay in this project and are excluded from the generated application.')));
      panel.append(details);
    }
    if(practices.length) {
      const details=node('details');details.dataset.testid='practice-checks';
      const failure=practices.some(p=>p.retry?.passed===false);
      details.open=failure;
      details.append(node('summary',failure?tr('重试检查发现偏差','Retry check found a discrepancy'):
        tr(`查看 ${practices.length} 项工程检查`,`View ${practices.length} engineering checks`)));
      for(const p of practices) {
        const block=node('section');
        const label=p.origin==='diagnostic'?tr('仅本地检查','Local diagnostic only'):tr('项目参考','Project reference');
        block.append(node('strong',`${tr(...p.title)} · ${p.version} · ${label}`),node('p',tr(...p.check)));
        const result=p.retry;
        if(result) {
          const rule={separate:tr('按用户要求分次记账，跳过重试检查','Separate transactions requested. Check skipped.'),
            reject:tr('用户要求拒绝重复操作','User requires rejection'),original:tr('用户要求返回原结果','User requires the original response'),
            unchanged:tr('默认检查业务状态不重复变更','Default check for duplicate effects')}[result.expected];
          const outcome=result.passed==null?tr('未判定','Inconclusive'):result.passed?tr('通过','Passed'):tr('有偏差','Mismatch');
          const actual=[result.status==='denied'?tr('已拒绝','Rejected'):result.status==='allowed'?tr('已允许','Allowed'):null,
            result.unchanged===true?tr('状态不变','State unchanged'):result.unchanged===false?tr('状态再次变更','State changed again'):null];
          const check=node('p',[rule,...actual,outcome].filter(Boolean).join(' · '));check.dataset.testid='retry-outcome';block.append(check);
        } else if(p.id==='stock-retry')block.append(node('p',tr('等待一次成功的过账或收货操作。','Waiting for a successful posting or receipt.')));
        for(const source of p.sources) {
          const link=node('a',source.label);link.href=source.url;link.target='_blank';link.rel='noopener noreferrer';
          block.append(link,' ');
        }
        details.append(block);
      }
      panel.append(details);
    }
    parent.append(panel);
  }
  function renderActiveDecisions(parent) {
    for (const decision of currentHostContext()?.activeDecisions ?? []) {
      const record = node('section');
      record.className = 'hci-subcard';
      record.append(node('h4', `Currently adopted · ${decision.current.label}`));
      if (decision.current.consequence) record.append(node('p', decision.current.consequence));
      if (decision.question) {
        const history = node('details');
        history.append(node('summary', tr('查看之前的决策问题','View previous decision question')), node('blockquote', decision.question));
        record.append(history);
      }
      parent.append(record);
    }
  }
  const outcome = {allowed: tr('允许','Allowed'), denied: tr('拒绝','Denied'), blocked: tr('阻断','Blocked')};
  function rows(container, value, key) {
    const field = node('label');
    field.append(node('span', label(key)));
    if (value === null) field.append(node('strong', 'null'));
    else if (typeof value === 'object') {
      const grid = node('div');
      grid.className = 'review-fields';
      const entries = Object.entries(value);
      if (!entries.length) grid.append(node('span', Array.isArray(value) ? 'No records' : 'No fields'));
      for (const [name, next] of entries) rows(grid, next, Array.isArray(value) ? `Record ${Number(name) + 1}` : name);
      field.append(grid);
    } else field.append(node('strong', typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value)));
    container.append(field);
  }
  function showScope(area,entry,heading=tr('可见范围','Row scope')){
    const scope=describeRowScope(entry,state,locale);
    if(scope){area.append(node('p',`${heading} · ${scope}`));return;}
    const details=node('details');
    details.append(node('summary',`${heading} · ${tr('含额外条件，展开核对完整规则','Additional conditions. Review the full rule')}`));
    for(const condition of [entry.visibility,entry.predicate].filter(Boolean))details.append(node('pre',printExpression(condition)));
    area.append(details);
  }
  function renderScenarioCondition(details, scenario) {
    const conditions = state.scenarioConditions?.entries.find(item => item.scenarioId === scenario.id);
    const pending = scenarioDraft?.scenarioAssociations?.some(item => item.scenarioId === scenario.id);
    if (conditions) {
      for (const policy of conditions.policies) details.append(node('p', `Applicable policy · ${policy.applicable}`), node('p', `Current policy · ${policy.current}`));
      const execution = {applicable: 'Run in this release', not_applicable: 'Retain original scenario and expectations', pending_review: 'Applicability policy requires confirmation'};
      details.append(node('p', execution[conditions.status]));
      for (const source of conditions.sources) details.append(node('blockquote', source.text));
      const technical = node('details');
      technical.append(node('summary', tr('场景条件详情','Scenario condition details')), node('code', `${conditions.basis.trajectoryId} · ${conditions.basisHash}`));
      details.append(technical);
    } else if (pending) {
      details.append(node('p', 'The original scenario policy will be retained. Save the draft to review applicability.'));
    }
    for (const correction of scenarioDraft?.reasonRepairs ?? []) if (correction.scenarioId === scenario.id) {
      details.append(node('p', `Technical correction pending · ${label(scenario.steps.find(step => step.id === correction.stepId)?.actionId)} · Add fixed rule refusal codes for denied steps.`));
    }
  }

  function reviewProposal(work) {
    if (!proposal) return;
    const card = node('section');
    card.className = 'review-proposal';
    card.append(node('h3', tr('审阅验收建议','Review acceptance proposal')));
    if(state.suggestion?.evidence?.method!=='process-compiler')card.append(node('p',tr('保存后将记录你对本次范围和验收条件的审阅。','Saving records your review of the proposed scope and acceptance.')));
    renderActiveDecisions(card);
    const proposalDetails = node('details');
    const comparison=state.suggestion?.evidence?.comparison;
    if (state.suggestion?.evidence?.method === 'process-compiler') {
      card.className += ' process-criteria';
      proposalDetails.open = true;
      card.append(node('p',tr('按原型在本机整理。请核对每项条件，直接改写有偏差的内容。确认后会保存审阅结果，正式应用仍需独立实测。','Drafted locally from the prototype. Check the roles and edit the criteria below. Replay shares the specification and still needs independent testing.')));
    }
    proposalDetails.append(node('summary', tr(`范围与验收 · ${proposal.capabilityIds?.length ?? 0} 项功能 · ${proposal.acceptance?.length ?? 0} 条标准`,`Scope and acceptance · ${proposal.capabilityIds?.length ?? 0} capabilities · ${proposal.acceptance?.length ?? 0} criteria`)));
    const scope = node('fieldset');
    scope.append(node('legend', tr('本次包含的功能','Capabilities in this release')));
    const proposalKey = `proposal:${suggestionHash ?? ''}`;
    const selected = new Set(draft.get(`${proposalKey}:scope`) ?? proposal.capabilityIds ?? []);
    proposal.capabilityIds = [...selected];
    for (const capability of state.capabilities) {
      const choice = node('input');
      choice.type = 'checkbox';
      choice.checked = selected.has(capability.id);
      choice.disabled = Boolean(scenarioDraft);
      const row = node('label');
      row.append(choice, document.createTextNode(capabilityLabel(capability)));
      scope.append(row);
      choice.addEventListener('change', () => {
        if (!active() || !content.contains(choice)) return;
        if (choice.checked) selected.add(capability.id);
        else selected.delete(capability.id);
        proposal.capabilityIds = [...selected];
        draft.remember(`${proposalKey}:scope`, tr('本次包含的功能','Capabilities in this release'), proposal.capabilityIds);
      });
    }
    proposalDetails.append(scope);
    if(comparison?.quotes?.length){
      const panel=node('details');panel.className='review-compare';
      panel.append(node('summary',tr(`待对照的原话 · ${comparison.quotes.length} 条`,`Original wording to check · ${comparison.quotes.length}`)));
      for(const quote of comparison.quotes)panel.append(node('blockquote',quote));
      panel.open=comparison.quotes.length<=3;proposalDetails.append(panel);
    }
    for (const criterion of proposal.acceptance ?? []) {
      const item = node('label');
      item.append(node('span',caption(state.names?.[criterion.id.replace(/^acceptance\.direct\./u,'')]) ?? tr('验收条件','Acceptance criterion')));
      const text = node('textarea');
      text.rows = Math.min(10,Math.max(2,criterion.text.split('\n').length+1));
      const field = `${proposalKey}:acceptance:${criterion.id}`;
      text.value = draft.get(field) ?? criterion.text;
      criterion.text = text.value;
      text.readOnly = Boolean(scenarioDraft);
      text.addEventListener('input', () => {
        if (!active() || !content.contains(text)) return;
        criterion.text = text.value;
        draft.remember(field, `Acceptance criterion · ${criterion.id}`, text.value);
      });
      item.append(text);
      const hint=comparison?.hints?.find(v=>v.operation===criterion.id.replace(/^acceptance\.direct\./u,''));
      if(hint){
        const note=node('small',tr('原型提示：','Prototype hint: ')+hint.message);
        note.className='review-hint';note.id='review-note-'+criterion.id;
        text.setAttribute('aria-describedby',note.id);proposalDetails.append(item,note);
      }else proposalDetails.append(item);
    }
    card.append(proposalDetails);
    const scenarios = node('details');
    scenarios.append(node('summary', `${tr('业务场景','Business scenarios')} · ${proposal.specification?.scenarios?.length ?? 0}`));
    for (const scenario of proposal.specification?.scenarios ?? []) {
      const details = node('details');
      details.append(node('summary', scenario.name ?? scenario.id));
      renderScenarioCondition(details, scenario);
      const steps = node('ol');
      const people=new Map();
      for (const step of scenario.steps ?? []) {
        if(step.actorId&&!people.has(step.actorId))people.set(step.actorId,people.size+1);
        const who=step.actorId?tr(`试用人 ${people.get(step.actorId)} · `,`Participant ${people.get(step.actorId)} · `):'';
        const item = node('li');
        item.append(node('strong', `${label(step.actionId ?? step.queryId)} · ${outcome[step.expect?.status] ?? tr('未完成','Incomplete')}`),
          node('p', `${who}${tr('角色 ·','Role ·')} ${step.actorRoles?.map(label).join(', ') || tr('未指定角色','No role')}`));
        if(Array.isArray(step.expect?.rows))item.append(node('p',tr(`应看到 ${step.expect.rows.length} 条记录。`,`Expected rows · ${step.expect.rows.length}`)));
        if(step.expect?.status==='denied')item.append(node('p',step.expect.reasonCodes?.includes('ROLE_DENIED')?
          tr('角色未获授权，拒绝且不改动数据。','Refuse the unauthorized role without changing data.'):
          tr('业务条件不符，拒绝且不改动数据。','Refuse the action and keep existing data.')));
        const detail=node('details');detail.append(node('summary',tr('示例输入与预期','Example inputs and expectations')));
        if (Object.keys(step.input ?? {}).length) rows(detail, step.input, tr('操作输入','Operation input'));
        if (step.expect?.state) rows(detail, step.expect.state, tr('预期业务状态','Expected business state'));
        if (step.kind === 'query' && Object.hasOwn(step.expect ?? {}, 'rows')) rows(detail, step.expect.rows, tr('预期查询结果','Expected query rows'));
        item.append(detail);
        steps.append(item);
      }
      details.append(steps);
      scenarios.append(details);
    }
    card.append(scenarios);
    for (const metric of proposal.specification?.qualityMeasurements ?? []) {
      const item = node('details');
      item.append(node('summary', `${label(metric.qualityId)} · ${metric.target} ${metric.unit}`),
        node('p', metric.setup), node('p', metric.workload), node('p', metric.procedure));
      card.append(item);
    }
    for (const validation of proposal.futureValidation ?? []) {
      const item = node('details');
      item.append(node('summary', `${(validation.targetIds ?? []).map(label).join(', ')} · Future validation`),
        node('p', validation.environment), node('p', validation.method), node('p', validation.criterion));
      card.append(item);
    }
    const conditions = state.scenarioConditions;
    const repairAvailable = scenarioDraft && conditions?.confirmed && suggestionIssues.some(item => ['SEMANTIC_MAPPING_OBSERVATION_UNKNOWN','RELEASE_SCENARIO_REPLAY_FAILED'].includes(item.code));
    const regenerateAvailable = !scenarioDraft && suggestionIssues.length > 0;
    const proceed = ((conditions && !conditions.confirmed) || repairAvailable || regenerateAvailable ? button : primaryButton)(scenarioDraft ? conditions ? tr('审阅来源与权限','Review sources and access') : tr('保存验收草稿','Save acceptance draft') : tr('确认验收条件','Confirm acceptance'), () => showSummary());
    proceed.disabled = suggestionIssues.length > 0 || Boolean(conditions && !conditions.confirmed);
    if (conditions && !conditions.confirmed && conditions.ok) {
      card.append(primaryButton(tr('确认场景规则','Confirm scenario policies'), async () => {
        const result = current(await req('confirm-scenario-conditions', {suggestionHash, confirmedConditions: true,
          reviewedConditions: conditions.entries.map(({scenarioId, basisHash}) => ({scenarioId, basisHash}))}));
        if (!diagnostics(result)) return;
        state.scenarioConditions = result;
        await showSummary();
      }));
    }
    if (conditions && !conditions.ok) for (const problem of conditions.blockers) card.append(node('p', problem.message));
    if (scenarioDraft?.observationRepairs?.length || scenarioDraft?.newScenarioReasonRepairs?.length) {
      const observations = node('details');
      observations.append(node('summary', tr('观察结果与拒绝条件变更','Observation and refusal changes')));
      for (const {planId, from, to} of scenarioDraft.observationRepairs ?? []) {
        observations.append(node('p', `${planId} · Original observation ${from} · Current observation ${to}`));
      }
      for (const {stepId, to} of scenarioDraft.newScenarioReasonRepairs ?? []) observations.append(node('p', `${stepId} · ${to.join(', ')}`));
      card.append(observations);
    }
    if (repairAvailable) {
      card.append(primaryButton(tr('提出局部修正','Propose scoped repair'), async () => {
        const result = current(await req('suggest-conditional-review', {repairObservationDraftHash: suggestionHash}));
        if (!result.draftReady) { diagnostics(result); return; }
        loadConditionalDraft(result);
      }, 'Reviewing observations…'));
    }
    if (regenerateAvailable) card.append(primaryButton(tr('重新生成验收建议','Regenerate acceptance proposal'), () => prepareProposal(), tr('正在准备验收建议…','Preparing acceptance proposal…')));
    if (suggestionIssues.length) {
      const problems = node('details');
      problems.open=true;
      problems.append(node('summary', `${tr('待解决问题','Unresolved issues')} · ${suggestionIssues.length}`));
      const entries = node('ul');
      for (const issue of suggestionIssues) entries.append(node('li', issue.message));
      problems.append(entries);
      card.append(problems);
    }
    card.append(proceed);
    work.append(card);
  }
  const sourceKinds = {behavior: tr('业务行为','Business behavior'), policy: tr('业务规则','Business rule'), observation: tr('查询与回读','Queries and readback'), quality: tr('质量约定','Quality contract'),
    exception: tr('异常处理','Exception handling'), scope: tr('范围','Scope'), goal: tr('目标','Goal'), example: tr('业务示例','Business example'), interaction_request: tr('交互或提问','Interaction or question'), unknown: tr('等待解释','Awaiting interpretation')};
  async function saveSourceKinds(changes) {
    if (!changes.length) return;
    const result = current(await req('correct-source-kinds', {reviewed: true, changes}));
    if (!diagnostics(result)) return;
    await loadReleaseReview();
    current();
    status.textContent = tr('来源分类已保存。','Source categories saved.');
  }
  function reviewSourceRecommendations(work) {
    if (!sourceRecommendations.length) return;
    const panel = node('details');
    panel.className = 'review-proposal';
    panel.dataset.testid='source-corrections';
    if(suggestionIssues.some(issue=>issue.code==='REVIEW_SOURCE_CATEGORIES_PENDING')){
      const notice=node('p',tr('验收草稿已暂停。可核对下方分类建议，或保留现有分类继续。',
        'Drafting paused. Review the suggestions below or keep the current categories.'));
      notice.className='studio-review-blocker';notice.dataset.testid='review-blocker';work.append(notice);
    }
    panel.append(node('summary',tr(`来源分类建议 · ${sourceRecommendations.length} 条`,`Source category suggestions · ${sourceRecommendations.length}`)),
      node('p',tr('分类会影响验收时如何使用原文。仅保存你勾选并确认的建议。','Categories affect how acceptance uses the source. Only selected and confirmed suggestions are saved.')));
    const choices = [];
    for (const recommendation of sourceRecommendations) {
      const obligation = state.sourceObligations.find(item => item.id === recommendation.obligationId);
      if (!obligation) continue;
      const row = node('section');
      row.className = 'hci-subcard';
      const select = node('input');
      select.type = 'checkbox';
      const field = `source-recommendation:${obligation.id}:${recommendation.kind}`;
      select.checked = draft.get(field) ?? false;
      if(select.checked)panel.open=true;
      select.addEventListener('change', () => {
        if (active() && content.contains(select)) draft.remember(field, `Proposed correction · ${obligation.source}`, select.checked);
      });
      const control = node('label');
      control.append(select, document.createTextNode(` ${sourceKinds[obligation.kind]} → ${sourceKinds[recommendation.kind]}`));
      row.append(node('blockquote', obligation.source), control, node('p', recommendation.reason));
      panel.append(row);
      choices.push({select, obligationId: obligation.id, kind: recommendation.kind});
    }
    const confirm = primaryButton(tr('确认来源分类','Confirm source categories'), () => saveSourceKinds(choices.filter(item => item.select.checked)
      .map(({obligationId, kind}) => ({obligationId, kind}))));
    const updateConfirm = () => { confirm.disabled = !choices.some(item => item.select.checked); };
    updateConfirm();
    panel.addEventListener('change', updateConfirm);
    panel.append(confirm);
    work.append(panel);
  }
  function reviewSourceKinds(work) {
    if (!state.sourceObligations?.length) return;
    const panel = node('details');
    panel.append(node('summary', tr('审阅原始来源和解释分类','Review original sources and interpretation categories')));
    const selections = [];
    for (const obligation of state.sourceObligations) {
      const row = node('section');
      row.className = 'hci-subcard';
      row.append(node('blockquote', obligation.source));
      const label = node('label', `Current category · ${sourceKinds[obligation.kind] ?? obligation.kind}`);
      const select = node('select');
      select.setAttribute('aria-label', `Correct category for source ${obligation.clauseId}`);
      for (const [kind, name] of Object.entries(sourceKinds)) select.append(new Option(name, kind));
      const field = `source-kind:${obligation.id}`;
      select.value = draft.get(field) ?? obligation.kind;
      select.addEventListener('change', () => {
        if (active() && content.contains(select)) draft.remember(field, `Source category · ${obligation.source}`, select.value);
      });
      label.append(select);
      row.append(label);
      panel.append(row);
      selections.push({obligation, select});
    }
    const confirm = button(tr('确认分类修正','Confirm category corrections'), () => saveSourceKinds(selections.filter(({obligation, select}) => obligation.kind !== select.value)
      .map(({obligation, select}) => ({obligationId: obligation.id, kind: select.value}))));
    const updateConfirm = () => { confirm.disabled = !selections.some(({obligation, select}) => obligation.kind !== select.value); };
    updateConfirm();
    panel.addEventListener('change', updateConfirm);
    panel.append(button(tr('建议分类修正','Suggest category corrections'), async () => {
      const result = current(await req('suggest-source-corrections'));
      sourceRecommendations = result.sourceCorrections ?? [];
      if (sourceRecommendations.length) { proposal = null; summary = null; input = null; render(); }
      if (diagnostics(result)) status.textContent = 'The model proposed no category corrections.';
    }, 'Checking source categories…'), confirm);
    work.append(panel);
  }
  // Present a small, readable decision for native processes. These are the
  // same server operations used by the itemized path. No write on opening.
  function individually(){
    separateReview=true;
    draft.remember('itemized',tr('逐项处理','Review individually'),true);
    render();
  }
  function simpleScope(){
    return sourceBatch({summary,working:state.working,get:draft.get,
      local:!separateReview&&preparesApplication&&state.processPrototype&&!!input&&!scenarioDraft&&
        !state.scenarioConditions&&state.suggestion?.evidence?.method==='process-compiler'&&
        !sourceRecommendations.length&&!suggestionIssues.length,
      scope:entry=>describeRowScope(entry,state,locale)});
  }
  async function submitScope(batch,reviewed){
    const generation=refreshGeneration,working={...state.working},payload=structuredClone(input);
    if(reviewed!==summary||!simpleScope())return render();
    const {access}=reviewed;
    let recorded=!batch.policies.length;
    try{
      if(!recorded){
        const authorization=await req('confirm-query-access',{...payload,confirmedAccess:true,
          policyReviewBasisHash:access.basisHash,policyHistoryHash:access.historyHash,policyDecisions:batch.policies},working);
        if(!diagnostics(authorization))return;
        recorded=true;
      }
      const after=await req('review-summary',payload,working);
      assertPinned(generation,working);
      if(!authorizationMatches(reviewed,after)){
        await loadReleaseReview(generation);
        status.textContent=tr('原文、关联或权限已变化。请按当前版本重新核对。','The sources, mappings or access changed. Review the current version.');
        return;
      }
      const captured=await req('capture-review',{...payload,sourceReviewBasisHash:after.basisHash,reviewed:batch.sources},working);
      assertPinned(generation,working);
      if(!captured.ok){updateSummary(after);render();diagnostics(captured);return;}
      await loadReleaseReview(generation);
      assertPinned(generation,working);
      if(!captured.hash||state.contract?.hash!==captured.hash){
        status.textContent=tr('范围已更新，请重新核对。','The scope changed. Review it again.');return;
      }
      if(applicationEnvironment?.selected===null&&!applicationEnvironment.error)await prepareApplication(null,true);
    }catch(error){
      if(error===inactive)throw error;
      // Never repeat a submission after a lost response. Read back the last
      // saved decision, then wait for an explicit action from that screen.
      await loadReleaseReview(generation);
      const saved=state.contract?tr('审阅已保存。','Review saved. '):summary?.access?.entries.length&&summary.access.entries.every(e=>e.status==='confirmed')?
        tr('查看授权已保存。','Access saved. '):'';
      status.textContent=saved+tr('请核对当前进度后继续。','Review the latest progress and continue. ')+(error.message??'');
    }
  }
  function conciseScope(work,batch,reviewed){
    const area=node('section');area.className='release-scope';area.dataset.testid='compact-scope';
    area.append(node('h3',tr('这次要实现的需求','Requirements for this release')));
    renderActiveDecisions(area);
    const list=node('ol');
    for(const item of reviewed.sources)list.append(node('li',item.source??item.text));
    area.append(list,node('h3',tr('谁能看到哪些内容','Who can see what')));
    const change=reviewed.access.entries[0].removalChange;
    if(change){
      const parent=caption(change.parent),children=reviewed.access.entries.filter(e=>e.basis.operationId!=='query.work.q0').map(e=>caption(e.name)).join(tr('、',', '));
      const message=children?tr(`删除${parent}后，这条${parent}和关联的${children}一起隐藏。查看角色不变。`,
        `Deleting a ${parent} hides it and its related ${children}. The same roles retain access.`):
        tr(`删除${parent}后，这条${parent}将隐藏。查看角色不变。`,`Deleted ${parent} entries will be hidden. The same roles retain access.`);
      const note=node('p',message);note.dataset.testid='access-change';area.append(note);
    }
    for(const entry of reviewed.access.entries){
      const row=node('section'),people=entry.roleNames.map(caption).join(tr('、',', '));
      const parent=reviewed.access.entries.find(e=>e.basis.operationId==='query.work.q0');
      row.append(node('strong',caption(entry.name)),node('span',people),node('p',describeRowScope(entry,state,locale,parent)));
      area.append(row);
    }
    if(reviewed.access.entries.some(e=>e.additionalFeedback))area.append(node('p',tr('本轮补充了要求，查看角色和范围未变，请再次授权。','Your requirements changed. The same roles and visibility need your authorization again.')));
    const pending=batch.policies.length;
    const prompt=pending?tr('将上面的原文全部纳入本次范围，并按所列角色和条件授权查看。','Include all sources above and authorize access under the roles and conditions shown.'):
      tr('以上查看权限已授权。继续将纳入所有列出的原文。','Access is already authorized. Continue to include all sources shown.');
    area.append(node('p',prompt+tr(' 如需首次制定方案，将在本机整理。还不会生成应用。',' A first app plan will be prepared locally if needed. This does not start a build.')));
    const actions=node('footer');
    const confirmLabel=change?tr('纳入原文并更新查看权限','Include sources and update access'):
      pending?tr('纳入原文并授权查看','Include sources and authorize access'):tr('纳入原文并继续','Include sources and continue');
    actions.append(primaryButton(confirmLabel,
        ()=>submitScope(batch,reviewed),tr('正在核对并保存…','Checking and saving…')),
      button(tr('逐项处理','Review individually'),individually));
    area.append(actions);work.append(area);
  }
  function continuityReview(work, review) {
    const area=node('section');
    area.className='release-continuation';
    area.append(node('h3',tr('应用方案已采用','Application plan adopted')),
      node('p',tr('应用方案已对齐。刚才核对的业务规则、成员权限和原文均未改变。','The app plan matches the workflow. The rules, permissions and sources you just reviewed are unchanged.')));
    const group=(title,items,display)=>{
      if(!items.length)return;
      const details=node('details'),list=node('ul');
      details.append(node('summary',`${title} · ${items.length}`));
      for(const item of items)list.append(node('li',display(item)));
      details.append(list);area.append(details);
    };
    group(tr('验收条件','Acceptance criteria'),review.acceptance,item=>item.text);
    group(tr('原文与范围','Sources and scope'),review.sources,item=>[
      item.disposition==='confirmed'?tr('纳入','Included'):tr('暂缓','Deferred'),item.text,item.note].filter(Boolean).join(' · '));
    if(review.queries.length){
      area.append(node('h4',tr('以下查询将继续授权','Query permissions to renew')));
      for(const entry of review.queries){
        const roles=entry.access==='public'?tr('公开','Public'):entry.roles.map(name=>trialCaption(name,{locale})).join(tr('、',', '));
        showScope(area,entry,`${trialCaption(entry.name,{locale})} · ${roles}`);
      }
    }
    const resume=async build=>{
      const generation=refreshGeneration,working={...state.working};
      let result;
      try{result=await req('confirm-environment-review',{reviewHash:review.hash,confirmed:true},working);}
      catch(error){
        if(error===inactive)throw error;
        await loadReleaseReview(generation);
        status.textContent=state.contract?tr('审阅已保存。生成尚未开始，请核对后继续。','Review saved. The build has not started. Check the version and continue.'):
          tr('未能确认审阅结果。已重新读取进度，请核对后继续。','Could not confirm the review. Check the refreshed status before continuing.');
        return;
      }
      if(!diagnostics(result))return;
      await loadReleaseReview(generation);
      assertPinned(generation,working);
      if(!build)return;
      if(!localBuildReady({working,environment:applicationEnvironment,contract:state.contract,captured:result})||fixedRelease()){
        status.textContent=tr('请核对当前版本和应用方案，再决定是否生成。','Review the current version and plan before building.');return;
      }
      const expected=replacementPin(applicationEnvironment.selected);
      if(expected)await confirmAndAdopt({captured:result,expected});
    };
    const canBuild=onAdopted&&state.processPrototype&&review.queries.length&&review.queries.every(q=>q.access==='restricted'&&describeRowScope(q,state,locale));
    if(canBuild){
      area.append(node('p',tr('沿用上述验收条件、原文和查看权限。已有本机实现时立即生成。需要额外开发时会先停下，部署仍由你决定。','Keep these criteria, sources and access. Build locally if supported. Additional development needs a separate decision. You choose when to deploy.')),
        primaryButton(tr('沿用授权并生成应用','Renew access and build app'),()=>resume(true),tr('正在核对并准备生成…','Checking and preparing the build…')));
    }
    const confirm=(canBuild?button:primaryButton)(tr('仅保存授权','Save authorization only'),()=>resume(false),tr('正在回放已确认的业务…','Replaying the reviewed workflow…'));
    confirm.dataset.testid='review-environment-continuation';
    area.append(confirm,button(tr('重新逐项审阅','Review each item again'),individually));
    work.append(area);
  }

  function render() {
    if (!active()) return;
    content.replaceChildren();
    const work = node('div');
    work.className = 'hci-card-body';
    const fixed = fixedRelease();
    const prior=!fixed&&!state.contract&&state.versions.find(v=>v.needsReview);
    if(prior){
      const message=prior.needsReview==='validator'?
        tr('验证程序已更新。原需求和试用记录仍保留，请按当前版本重新核对，再生成应用。','The validator has changed. Your requirements and trial records are still available. Review them under this version before building.'):
        tr('原有确认仍可在版本记录中查看。请重新核对当前的验收条件和访问范围。','The earlier confirmation remains in history. Review the current acceptance criteria and access scope.');
      const note=node('p',message);note.dataset.testid='review-recheck';work.append(note);
    }
    const currentEnvironment = sameWorking(applicationEnvironment?.working, state.working) && !applicationEnvironment?.error
      ? applicationEnvironment : null;
    if(state.contract&&preparesApplication&&currentEnvironment?.mapping){
      const {kind,accounts,pending,contacts}=currentEnvironment.mapping;
      const text=accounts?
        tr('当前方案支持本机开通账号。公开注册、登录和用户管理还需接入正式账号系统，生成时可能调用编程模型。','Accounts can be provisioned locally. Public registration, sign-in and member administration still need integration and may use the coding model.'):
        kind==='supported'?tr('当前界面和操作有本机生成方案，生成后会独立检查。','This layout and its actions have a local implementation. Independent checks run after generation.'):
        tr('部分界面或操作需要单独开发，生成时可能调用编程模型。','Some views or actions need additional implementation. Building may use the coding model.');
      const line=node('p',text+(contacts?tr(' 收件人通过本机账号的联系码指定。',' Recipients are addressed by their local contact code.'):''));
      line.dataset.testid='review-mapping';work.append(line);
      if(pending?.length)work.append(node('p',tr(`本版尚未实现${pending.join('、')}。`,`Still unavailable in this version · ${pending.join(', ')}.`)));
    }
    if (state.contract && preparesApplication && !currentEnvironment) {
      work.append(node('p', tr('暂时无法读取应用方案，请刷新状态后继续。','Application preparation status is unavailable. Refresh it before continuing.')),
        primaryButton(tr('刷新应用状态','Refresh application status'), () => loadReleaseReview(), tr('正在检查应用状态…','Checking application status…')));
    } else if (state.contract && preparesApplication && currentEnvironment.update) {
      const {added,changed,removed,local}=currentEnvironment.update, pin=replacementPin(currentEnvironment.selected);
      const names=items=>items.map(caption).join(tr('、',', '));
      const notes=[added.length&&tr(`新增${names(added)}`,`Added ${names(added)}`),
        changed.length&&tr(`修改了${names(changed)}的填写项`,`Updated inputs for ${names(changed)}`),
        removed&&tr(`移除 ${removed} 项操作`,`Removed ${removed} operations`)].filter(Boolean);
      work.append(node('h3',tr('应用方案需要更新','Update the app plan')),
        node('p',notes.length?notes.join(tr('。','. '))+tr('。','.'):tr('页面操作已变化。','Page controls have changed.')));
      if(local && state.processPrototype && pin)work.append(
        node('p',tr('继续使用原来的技术方案和数据库。采用方案后，当前应用仍可使用，部署时才切换。','Keep the existing technology and database. The current app stays available until deployment.')),
        primaryButton(tr('按原型更新应用方案','Update app plan from prototype'),()=>prepareApplication(pin,true),tr('正在同步操作…','Updating operations…')));
      else if(pin)work.append(node('p',tr('原方案含定制配置，请核对更新后的技术和存储选项。','Review the updated technology and storage choices for your custom app.')),
        primaryButton(tr('起草更新方案','Draft updated plan'),()=>prepareApplication(pin),tr('正在准备方案…','Preparing proposal…')));
    } else if (state.contract && preparesApplication && !currentEnvironment.selected) {
      if (state.processPrototype) {
        work.append(node('p',tr('规格回放通过。可以在本机整理电脑浏览器应用方案。正式应用使用独立的 SQLite 空库，试用记录留在原型。','Replay passed. Prepare a desktop web app locally with a separate empty SQLite database. Trial data stays in the prototype.')),
          primaryButton(tr('按原型整理应用方案','Prepare app from prototype'), () => prepareApplication(null,true),tr('正在整理方案…','Preparing proposal…')),
          button(tr('用 AI 起草应用方案','Draft app proposal with AI'), prepareApplication));
      } else work.append(node('p', tr('规格回放通过。下一步用 AI 起草应用方案，供你核对。正式生成需另行确认。','Specification replay passed. AI can now draft an application proposal for review. Building the app requires your confirmation.')),
        primaryButton(tr('起草应用方案','Draft application proposal'), prepareApplication, tr('正在准备应用方案…','Preparing application proposal…')));
    } else if (fixed) {
      const link = node('a', tr('下载规格','Download specification'));
      link.href = `${base}/${encodeURIComponent(fixed.confirmation.id)}`;
      link.download = '';
      work.append(node('p', tr('已确认需求，可以开始生成应用。','The confirmed requirements are ready for generation.')), link);
      work.append(primaryButton(onAdopted ? tr('确认并生成应用','Confirm and build app') : tr('采用规格并准备开发','Adopt specification and prepare development'), () => adoptRelease(fixed), tr('正在准备生成…','Preparing generation…')));
    } else if (state.contract) {
      work.append(node('p', tr('规格回放通过。确认本次范围后即可开始生成。','Specification replay passed. Confirm this scope to start generation.')),
        primaryButton(onAdopted ? tr('确认并生成应用','Confirm and build app') : tr('确认并准备开发','Confirm and prepare development'), confirmAndAdopt, tr('正在确认需求并准备生成…','Confirming requirements and preparing generation…')));
    } else if (preparesApplication && !separateReview && state.continuation && !proposal && !input && !summary) {
      continuityReview(work,state.continuation);
    } else {
      const initial=!state.scenarioConditions && !scenarioDraft && !proposal && !summary;
      if(initial)renderPrototypeFlow(work);
      reviewSourceRecommendations(work);
      if (initial) {
        const local = state.processPrototype && !sourceRecommendations.length && !state.archivedScenarioSeed;
        if (local) {
          work.append(node('p',tr('按当前流程整理可编辑的验收条件，不调用模型。审阅完成后，选择「确认并生成应用」才开始开发。','Draft editable acceptance criteria locally without a model call. Development starts only after “Confirm and build app”.')),
            primaryButton(tr('按原型整理验收条件','Prepare criteria from prototype'), prepareLocalReview, tr('正在核对试用步骤…','Checking prototype steps…')));
        } else work.append(node('p', onAdopted
          ? tr('起草验收条件会使用 AI。选「确认并生成应用」后才开始开发。',
            'Drafting uses AI. Development starts only after “Confirm and build app”.')
          : tr('起草验收条件会使用 AI，不会启动开发。','Drafting uses AI and does not start development.')));
        work.append((local ? button : primaryButton)(sourceRecommendations.length ? tr('保留分类并起草验收条件','Keep categories and draft criteria') : tr('用 AI 起草验收条件','Draft acceptance criteria with AI'),
          () => prepareProposal(), tr('正在准备验收建议…','Preparing acceptance proposal…')));
        if (state.archivedScenarioSeed) {
          const objectives = node('textarea');
          objectives.maxLength = 6000;
          objectives.rows = 3;
          bindDraft(objectives, 'objectives', tr('补充验收目标','Additional acceptance objectives'));
          const label = node('label', tr('补充验收目标（选填）','Additional acceptance objectives (optional)'));
          label.append(objectives);
          work.append(label, button(tr('生成包含条件场景的验收草稿','Propose acceptance draft with conditional scenarios'), async () => {
            const result = current(await req('suggest-conditional-review', {sourceSuggestionHash: state.archivedScenarioSeed, reviewObjectives: objectives.value.trim()}));
            if (!result.draftReady) { diagnostics(result); return; }
            loadConditionalDraft(result);
          }, tr('正在起草场景…','Drafting scenarios…')));
        }
      }
      if (!summary) reviewProposal(work);
      const details = node('details');
      details.open = advancedDetails?.open ?? false;
      advancedDetails = details;
      contractArea.readOnly = Boolean(scenarioDraft);
      details.append(node('summary', scenarioDraft ? tr('场景声明','Scenario declarations') : tr('高级编辑器','Advanced editor')), contractArea);
      if (!scenarioDraft) details.append(button(tr('保存编辑后的验收内容','Save acceptance from advanced editor'), () => showSummary(JSON.parse(contractArea.value))));
      reviewSourceKinds(details);
      if(!summary||!simpleScope())work.append(details);
    }
    const compact=summary&&!state.contract&&simpleScope();
    if(compact)conciseScope(work,compact,summary);
    else if (summary && !state.contract) {
      const review = node('details');
      review.open = true;
      review.append(node('summary', tr('审阅来源与权限','Review sources and access')), node('p', tr('请逐项确认原始来源在本次发布中的用途。权限变更需要你的授权。','Choose how each original source participates in this release. Access changes require your authorization.')));
      renderActiveDecisions(review);
      const access = summary.access;
      const accessPanel = node('section');
      accessPanel.className = 'hci-subcard';
      accessPanel.append(node('h3', tr('查询权限授权','Query access authorization')));
      if (access?.blockers?.length) for (const issue of access.blockers) accessPanel.append(node('p', issue.message));
      const accessLabels = {confirmed: tr('已授权','Authorized'), requires_confirmation: tr('等待授权','Awaiting authorization'), requires_replacement: tr('变更待授权','Replacement requires confirmation')};
      const policyDecisions = [];
      for (const entry of access?.entries ?? []) {
        const row = node('section');
        row.append(node('h4', `${caption(entry.name)} · ${accessLabels[entry.status]}`),
          node('p', `${tr('可查看的角色','Access roles')} · ${entry.basis.access === 'public' ? tr('公开，包括未登录访问','Public, including access without a role') : entry.roleNames.map(caption).join(tr('、',', '))}`),
          node('blockquote', entry.source));
        showScope(row,entry);
        if(entry.additionalFeedback)row.append(node('p',tr('本轮补充了业务要求，查看角色和可见记录范围不变。请核对后重新授权。','New business details were added. Review the same roles and record scope again.')));
        if (entry.status !== 'confirmed') {
          const replaces = entry.status === 'requires_replacement';
          const reason = replaces ? node('input') : null;
          if (replaces) {
            row.append(node('p', `${tr('原查看角色','Previous access')} · ${entry.prior.access === 'public' ? tr('公开','Public') : entry.prior.roleNames.map(caption).join(tr('、',', '))}`));
            const columns=entry.projectionChange?.added?.map(caption).join(tr('、',', '));
            if(columns)row.append(node('p',tr(`查看角色和记录范围不变。新增可见字段为${columns}。`,`The same roles see the same records. New visible fields include ${columns}.`)));
            const label = node('label',columns?tr('这些角色为什么需要看到新增字段？','Why do these roles need the additional fields?'):tr('本次调整可见范围的原因','Reason for access change'));
            reason.required = true;
            bindDraft(reason, JSON.stringify(['access', entry.basis, entry.prior.id]), `Access change reason · ${entry.name}`);
            label.append(reason);
            row.append(label);
          }
          policyDecisions.push({operationId: entry.basis.operationId, supersedes: entry.prior?.id ?? null,
            decision: replaces ? 'replace-policy' : 'confirm-source-policy', reason});
        }
        accessPanel.append(row);
      }
      if (access?.ok && policyDecisions.length) accessPanel.append(primaryButton(tr('授权查询访问','Authorize query access'), async () => {
        const missing = policyDecisions.find(item => item.reason && !item.reason.value.trim());
        if (missing) { missing.reason.focus(); status.textContent = tr('请说明授权变更的原因。','Enter a reason for the access change.'); return; }
        const result = current(await req('confirm-query-access', {...input, confirmedAccess: true, policyReviewBasisHash: access.basisHash,
          policyHistoryHash: access.historyHash, policyDecisions: policyDecisions.map(({reason, ...item}) => ({...item, ...(reason ? {reason: reason.value} : {})}))}));
        if (!diagnostics(result)) return;
        const available = await readSummary();
        current();
        if (available) status.textContent = tr('查询访问已授权，请核对原文与预期。','Access policy confirmed. Continue reviewing sources and expectations.');
      }));
      if (access?.entries.length || access?.blockers?.length) {
        if (!policyDecisions.length && !access?.blockers?.length) {
          const authorized = node('details');
          authorized.append(node('summary', `${tr('已授权查询','Authorized query access')} · ${access.entries.length}`), accessPanel);
          review.append(authorized);
        } else review.append(accessPanel);
      }

      const accessEvidence = node('details');
      accessEvidence.append(node('summary', tr('查看权限验收依据','View access acceptance evidence')));
      for (const permission of summary.permissions ?? []) {
        const box = node('section');
        box.className = 'hci-subcard';
        box.append(node('h4', permission.name), node('p', `${tr('可查询的角色','Query audience')} · ${permission.roleNames.join(', ') || tr('全部试用角色','All trial roles')}`),
          node('p', `${tr('验收角色','Acceptance roles')} · ${permission.proposedRoleNames.join(', ') || tr('待核对','Pending confirmation')}`));
        showScope(box,permission);
        if (permission.deniedRoleNames.length) box.append(node('p', `${tr('拒绝访问的角色','Denied roles')} · ${permission.deniedRoleNames.map(roles => roles.join(' + ') || tr('未指定角色','No role')).join(', ')}`));
        for (const binding of permission.readbackBindings ?? []) {
          box.append(node('p', `${tr('历史记录','History')} · ${label(binding.entityId)} · ${label(binding.fieldId)} · ${label(binding.audienceId)}`));
        }
        const source = summary.sources.find(item => item.id === permission.obligationId);
        if (source) box.append(node('blockquote', source.source ?? source.text));
        accessEvidence.append(box);
      }
      if (summary.permissions?.length) review.append(accessEvidence);
      const choices = [];
      if (summary.sources.filter(item=>!item.unresolved&&!item.referenceContext).length > 1) {
        const select = node('button',tr('将待选原文填为本次范围','Include pending sources in scope'));
        select.type='button';select.className='btn small';
        select.addEventListener('click',()=>{
          if (!active() || !content.contains(select)) return;
          let count = 0;
          for (const {choice,eligible,reason} of choices) if (eligible && !choice.value && !reason.value) {
            choice.value='confirmed';choice.dispatchEvent(new Event('change'));count++;
          }
          status.textContent=tr(`已填入 ${count} 项，可逐项调整。点击「确认来源」后才提交。`,`Filled ${count} choices. Check each item before confirming sources.`);
        });
        review.append(select);
      }
      for (const item of summary.sources) {
        const box = node('div');
        box.className = 'hci-subcard source-choice';
        box.append(node('blockquote', item.source ?? item.text));
        const classification = summary.sourceClassifications[item.clauseId];
        const description = item.unresolved ? 'Unresolved original material retained verbatim · defer out of scope with a reason before release'
          : item.referenceContext ? `Reference context · ${item.rationale}` : classification ? classification.kind
            : item.plans.flatMap(plan => plan.mappings ?? []).map(mapping => label(mapping.objectId)).join(', ');
        box.append(node('small', description && state.suggestion?.evidence?.method==='process-compiler' && !item.unresolved ? tr('建议关联 · ','Suggested match · ')+description : description || tr('等待解释','Awaiting interpretation')));
        if (item.unresolved && item.rationale) box.append(node('p', item.rationale));
        if (item.referenceTable) {
          const table = node('table'), head = node('thead'), header = node('tr'), body = node('tbody');
          for (const column of item.referenceTable.columns) header.append(node('th', `${column.label} · ${column.role}`));
          head.append(header);
          for (const row of item.referenceTable.rows) {
            const cells = node('tr');
            for (const column of item.referenceTable.columns) cells.append(node('td', row.values[column.id]));
            body.append(cells);
          }
          table.append(head, body);
          const details = node('details');
          details.append(node('summary', tr('原始决策表','Original decision table')), table);
          for (const column of item.referenceTable.binding?.columns ?? []) {
            const heading = item.referenceTable.columns.find(item => item.id === column.columnId)?.label ?? column.columnId;
            details.append(node('p', `${heading} → ${label(column.operationId)} · ${column.location}${column.pointer}`));
            for (const entry of column.valueMap) details.append(node('p', `${entry.sourceValue} → ${JSON.stringify(entry.value)}`));
          }
          box.append(details);
        }
        const choice = node('select');
        choice.setAttribute('aria-label',tr('本次范围','Source disposition')); 
        choice.append(new Option(tr('待核对','Pending review'), ''));
        if (item.unresolved) choice.append(new Option(tr('推迟到以后处理','Defer out of scope'), 'deferred'));
        else choice.append(new Option(tr('纳入本次范围','Confirm in this release'), 'confirmed'), new Option(tr('暂缓','Defer'), 'deferred'));
        const field = `source-disposition:${item.id}`;
        const sourceLabel = item.source ?? item.text;
        choice.value = draft.get(field) ?? '';
        const reason = node('input');
        reason.placeholder = item.unresolved ? tr('推迟未决原文的原因（必填）','Reason for deferring this unresolved original text (required)') : tr('暂缓原因','Reason for deferral');
        bindDraft(reason, `${field}:reason`, `${item.unresolved ? 'Unresolved-source deferral reason' : 'Deferral reason'} · ${sourceLabel}`);
        reason.hidden = !item.unresolved && choice.value !== 'deferred';
        choice.addEventListener('change', () => {
          if (!active() || !content.contains(choice)) return;
          if (!item.unresolved) reason.hidden = choice.value !== 'deferred';
          draft.remember(field, `Source disposition · ${sourceLabel}`, choice.value);
        });
        choices.push({id: item.id, choice, reason, eligible:!item.unresolved&&!item.referenceContext});
        box.append(choice, reason);
        review.append(box);
      }
      const approvals = [];
      if (summary.expectations?.rows.length) {
        const steps = node('details');
        steps.className = 'release-step-review';
        const count=summary.expectations.rows.filter(row=>row.reviewable).length;
        steps.open=count>0;
        const title=count?tr(`可逐项核对 · ${count} 条`,`${count} steps available for review`):tr(`查看自动回放 · ${summary.expectations.rows.length} 步`,`Replay details · ${summary.expectations.rows.length} steps`);
        steps.append(node('summary',title));
        if(count)steps.append(node('p', tr('勾选你已审阅的角色与结果。未选中的步骤将保持未确认状态。','Select only the exact roles and outcomes you have reviewed. Unselected steps remain unconfirmed.')));
        for (const row of summary.expectations.rows) {
          const {basis} = row;
          const item = node('details');
          item.append(node('summary', `${label(basis.operationId) || row.stepId} · ${outcome[basis.expected?.status] ?? basis.expected?.status ?? tr('自动回放','generated replay')} · ${basis.actorRoles?.map(label).join(', ') || tr('自动角色','automatic role')}`));
          for (const link of basis.links) item.append(node('blockquote', link.text));
          item.append(node('p', `${label(basis.operationId)} · ${tr('回放角色','Replay roles')} · ${row.replayRoles?.map(label).join(tr('、',', ')) || tr('无','none')}`));
          if (basis.expected) {
            const expected = node('pre', JSON.stringify(basis.expected, null, 2));
            expected.className = 'hci-pre';
            item.append(expected);
          }
          if (row.reviewable) {
            const label = node('label');
            const choice = node('input');
            choice.type = 'checkbox';
            choice.checked = false;
            label.append(choice, document.createTextNode(tr(' 我已核对此步骤、角色和预期结果。',' I confirm this step, its roles and its expected outcome.')));
            item.append(label);
            approvals.push({choice, stepId:row.stepId});
          } else item.append(node('p', !row.applicable ? tr('条件不适用。','Condition does not apply.') : tr('仅有回放记录，尚未独立确认。','Replay only · independent confirmation missing.')));
          steps.append(item);
        }
        review.append(steps);
      }
      const capture = (policyDecisions.length ? button : primaryButton)(choices.length ? tr('确认来源','Confirm sources') : tr('运行规格回放','Run specification replay'), async () => {
        const dispositions = choices.map(({id, choice, reason}) => ({obligationId: id, disposition: choice.value, note: reason.value}));
        const reviewed = dispositions.filter(item => item.disposition);
        if (choices.length && !reviewed.length) { status.textContent = tr('请先选择本次范围。','Choose a source disposition first.'); return; }
        try {
          const stepIds = approvals.filter(item => item.choice.checked).map(item => item.stepId);
          const result = current(await req('capture-review', {...input,
            ...(stepIds.length ? {expectationReview:{basisHash:summary.expectations.basisHash, stepIds}} : {}),
            ...(choices.length ? {sourceReviewBasisHash: summary.basisHash, reviewed} : {})}));
          if (scenarioDraft && result.blockers?.some(item => item.code === 'RELEASE_SCENARIO_REPLAY_FAILED')) {
            summary = null;
            suggestionIssues = result.blockers;
            render();
          }
          if (diagnostics(result)) { summary = null; input = null; await loadReleaseReview(); }
        } catch (error) {
          if (!['REQUIREMENTS_SOURCE_REVIEW_STALE','REQUIREMENTS_EXPECTATION_REVIEW_STALE'].includes(error.code)) throw error;
          current();
          const available = await readSummary();
          current();
          if (available) status.textContent = 'Source and access summaries refreshed. Review them before confirming again.';
        }
      });
      capture.disabled = !access?.ok || policyDecisions.length > 0;
      review.append(capture);
      work.append(review);
    }
    const versionDetails = node('details');
    versionDetails.append(node('summary', tr('版本与审阅详情','Version and review details')), node('p', `${tr('内部修订编号 · r','Internal revision · r')} ${state.working.revision}`));
    const replaces = state.contract && preparesApplication && !currentEnvironment?.update && replacementPin(currentEnvironment?.selected);
    if (replaces) versionDetails.append(node('p', `${tr('方案来源','Application source')} · ${replaces.sourceId}`),
      button(tr('更换应用方案','Replace application environment'), () => prepareApplication(replaces), tr('正在准备新方案…','Preparing application replacement…')));
    const capabilities = node('ul');
    for (const capability of state.capabilities) capabilities.append(node('li', capabilityLabel(capability)));
    if (capabilities.children.length) versionDetails.append(capabilities);
    if (state.contract) {
      const evidence = node('details');
      evidence.append(node('summary', tr('规格回放与步骤审阅','Specification replay and step review')), node('code', state.contract.hash));
      for (const step of state.contract.expectations?.rows ?? []) {
        evidence.append(node('p', `${step.stepId} · ${step.basis.origin} · ${step.prototype.status}`));
      }
      if (state.contract.evidence) {
        const receipt = node('pre', JSON.stringify(state.contract.evidence, null, 2));
        receipt.className = 'hci-pre';
        evidence.append(receipt);
      }
      versionDetails.append(evidence);
    }
    renderPreviousDraft(versionDetails);
    const history = node('details');
    history.append(node('summary', `${tr('已确认规格','Confirmed specifications')} · ${state.versions.length}`));
    for (const item of state.versions) {
      const link = node('a', `Download revision ${item.confirmation.workingRevision}`);
      link.href = `${base}/${encodeURIComponent(item.confirmation.id)}`;
      link.download = '';
      const row = node('p');
      row.append(link, document.createTextNode(` · ${new Date(item.confirmation.confirmedAt).toLocaleString('en-GB')}`));
      const expectations = node('a', 'Step review');
      expectations.href = `${link.href}/expectations`;
      expectations.download = '';
      if (item.hasStepReview) row.append(document.createTextNode(' · '), expectations);
      history.append(row);
    }
    const revisions = node('details');
    revisions.append(node('summary', tr('工作版本历史','Working version history')));
    for (const revision of [...state.revisions].reverse()) {
      if (revision === state.working.revision) continue;
      revisions.append(button(`Restore revision ${revision} as a new version`, async () => {
        const result = current(await req('restore-work', {revision}));
        if (!diagnostics(result)) return;
        if (onRestored) await onRestored();
        else await loadReleaseReview();
      }));
    }
    versionDetails.append(history, revisions);
    work.append(versionDetails);
    content.append(work);
  }
  const section = node('section');
  section.className = 'requirements-release';
  section.setAttribute('aria-label', tr('核对业务流程与需求','Review workflow and requirements'));
  root.append(section);
  section.append(content, status);
  void refresh();
  return {
    refresh,
    destroy() {
      destroyed = true;
      section.remove();
    },
  };
}
