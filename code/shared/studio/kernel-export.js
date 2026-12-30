import { independentStatus } from '../independent-status.js';
import { understanding } from './kernel-understanding.js';

// A review is an ephemeral snapshot. The server supplies the version, digest
// and items; closing, errors and a changed snapshot discard any consent.
export function reviewKernelExport({
  kernel, hash, tr, trigger, requestReview, confirm, deliveryAction, onAppStarted,
  onExcludeDefault,
  harnesses = [], active, developer = false, renderUnderstanding = understanding,
  blockedMessage = '', blockedQuotes = [],
}) {
  const { current, history = [], session } = kernel;
  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text !== undefined && text !== null && text !== '') node.textContent = String(text);
    if (cls) node.className = cls;
    return node;
  };
  const button = (text, cls) => {
    const node = el('button', text, cls);
    node.type = 'button';
    return node;
  };
  const deliveryBase = { method: 'export', session, number: current.number, hash };
  const available = harnesses.some(item => item.id === 'deepseek-harness' && item.status === 'active');
  let selectedHarness = available ? 'deepseek-harness' : 'kernel-native';
  let closed = false;
  let building = false;
  let snapshot = null;
  let consent = null;
  let requestSequence = 0;

  const dialog = el('dialog', '', 'kernel-export');
  dialog.dataset.testid = 'kernel-export-review';
  dialog.setAttribute('aria-labelledby', 'kernel-export-title');
  const title = el('h2', tr('生成应用', 'Generate app') + ` · V${current.number}`);
  title.id = 'kernel-export-title';
  const body = el('div', '', 'ke-body');
  const contents = el('section', '', 'kernel-export-contents');
  const intro = el('div', '', 'ke-intro');
  intro.append(
    el('span', tr('当前工作版', 'CURRENT WORKING VERSION'), 'ke-eyebrow'),
    el('h3', tr('确认后开始生成', 'Ready to generate'), 'ke-intro-title'),
    el('p', tr('生成本机应用和交付包。试用记录不会带入新应用，生成后还需验收和部署。',
      'Create a local app and delivery package. Trial records stay separate. Acceptance and deployment follow generation.')),
  );
  contents.append(intro);

  const reviewAuthNote = el('p', tr('本机应用需账号登录，预设角色不代表匿名开放。若需求包含免登录访问，本机应用尚不支持，不能计为已验收。',
    'The local app requires account login; predefined roles do not grant anonymous access. Login-free access is not supported and cannot be considered accepted.'), 'ke-warning ke-native-auth');
  reviewAuthNote.dataset.testid = 'kernel-export-native-auth-note';

  const reviewSection = el('section', '', 'ke-review');
  reviewSection.dataset.testid = 'kernel-export-facts';
  contents.append(reviewSection);

  const options = el('details', '', 'ke-options');
  const optionSummary = el('summary');
  const selectedMethod = el('span', '', 'ke-selected-method');
  optionSummary.append(el('span', tr('生成方式和可选设置', 'Generation method and settings')), selectedMethod);
  options.append(optionSummary);
  const optionBody = el('div', '', 'ke-options-body');
  const track = (value, name, description, disabled) => {
    const label = el('label', '', 'ke-track');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'aisep-delivery-harness';
    radio.value = value;
    radio.checked = selectedHarness === value;
    radio.disabled = disabled;
    const copy = el('span', '', 'ke-track-copy');
    copy.append(el('strong', name), el('span', description));
    label.append(radio, copy);
    return { label, radio };
  };
  const harness = track('deepseek-harness', tr('工程生成', 'Engineering build'), available
    ? tr('使用 DeepSeek Harness 生成应用，可能调用模型。', 'Uses DeepSeek Harness and may call a model.')
    : tr('本机 DeepSeek Harness 尚未就绪。', 'DeepSeek Harness is unavailable on this computer.'), !available);
  const native = track('kernel-native', tr('本机应用', 'Local app'),
    tr('按当前工作版生成带独立数据库的本机应用，不调用模型。', 'Create a local app with its own database from the current version, without a model call.'), false);
  const config = el('div', '', 'ke-config');
  const select = (labelText, testid, entries) => {
    const label = el('label', '', 'ke-field');
    const input = document.createElement('select');
    if (testid) input.dataset.testid = testid;
    for (const [value, text] of entries) {
      const option = el('option', text);
      option.value = value;
      input.append(option);
    }
    label.append(el('span', labelText), input);
    return { label, input };
  };
  const strategy = select(tr('工程生成策略', 'Build strategy'), '', [
    ['full-stack-spec', tr('按规格生成完整应用', 'Build a full app from the specification')],
    ['kernel-backed', tr('内核支撑与定制界面', 'Kernel-backed with a custom interface')],
  ]);
  const execution = select(tr('任务调度', 'Task execution'), 'kernel-export-execution-mode', [
    ['single-guided', tr('单会话交付', 'Single-session delivery')],
    ['workflow-dag', tr('按任务依赖调度', 'Dispatch by task dependencies')],
  ]);
  const customLabel = el('label', '', 'ke-field');
  const custom = document.createElement('textarea');
  custom.rows = 2;
  custom.placeholder = tr('可选的外观或功能要求', 'Optional visual or functional instructions');
  customLabel.append(el('span', tr('补充要求', 'Additional instructions')), custom);
  config.append(strategy.label, execution.label, customLabel);
  function syncTrack() {
    selectedHarness = harness.radio.checked ? 'deepseek-harness' : 'kernel-native';
    config.hidden = selectedHarness !== 'deepseek-harness';
    reviewAuthNote.hidden = selectedHarness !== 'kernel-native';
    selectedMethod.textContent = selectedHarness === 'deepseek-harness'
      ? tr('工程生成 · 可能调用模型', 'Engineering build · may use a model')
      : tr('本机应用 · 不调用模型', 'Local app · no model call');
  }
  harness.radio.onchange = native.radio.onchange = syncTrack;
  syncTrack();
  optionBody.append(harness.label, native.label, config);
  options.append(optionBody);
  contents.append(options);

  const business = el('details', '', 'ke-business');
  business.append(el('summary', tr('查看当前业务范围', 'View current business scope')),
    renderUnderstanding(current, tr, history.at(-1), false, { review: developer }));
  contents.append(business);
  if (developer) {
    const engineering = el('details', '', 'kernel-export-engineering ke-business');
    engineering.append(el('summary', tr('工程详情', 'Engineering details')),
      el('strong', tr('契约哈希', 'Contract hash')), el('code', hash));
    contents.append(engineering);
  }
  const { unresolved } = independentStatus(current.verification);
  if (unresolved) {
    const warning = el('p', tr('部分规则尚未对齐，生成前请先核对。',
      'Some rules remain unresolved; review them before generating.'), 'ke-warning');
    warning.id = 'kernel-export-warning';
    dialog.setAttribute('aria-describedby', warning.id);
    contents.prepend(warning);
  }
  if (blockedMessage) {
    const blocker = el('div', blockedMessage, 'kw-review-blocker ke-warning');
    for (const quote of blockedQuotes) blocker.append(el('p', quote));
    contents.prepend(blocker);
  }
  body.append(contents);
  const status = el('p', '', 'ke-status');
  status.setAttribute('role', 'status');
  const actions = el('footer');
  const back = button(tr('返回原型', 'Back to prototype'), 'btn ghost');
  const submit = button(tr('确认生成应用', 'Confirm & generate app'), 'btn primary');
  submit.dataset.testid = 'kernel-export-confirm';
  submit.disabled = true;
  actions.append(back, submit);
  dialog.append(title, reviewAuthNote, body, status, actions);

  function close() {
    if (building) return;
    closed = true;
    requestSequence++;
    snapshot = consent = null;
    dialog.close();
    dialog.remove();
    trigger?.setAttribute('aria-expanded', 'false');
    trigger?.focus();
  }
  back.onclick = close;
  dialog.oncancel = event => { event.preventDefault(); close(); };
  function validReview(review) {
    return review && review.version === current.number && review.hash === hash &&
      typeof review.digest === 'string' && review.digest.length > 0 && Array.isArray(review.items) &&
      (review.confirmationScope === undefined || review.confirmationScope === 'implemented_working_version') &&
      ((review.status === 'none' && review.items.length === 0) ||
       (review.status === 'review_required' && review.items.length > 0)) &&
      review.items.every(item => item && typeof item.id === 'string' && item.id && typeof item.label === 'string') &&
      new Set(review.items.map(item => item.id)).size === review.items.length &&
      (review.historicalItems === undefined || (Array.isArray(review.historicalItems) &&
        review.historicalItems.every(item => item && typeof item.id === 'string' && item.id && typeof item.label === 'string' &&
          item.relevance?.status === 'historical_conflict') &&
        new Set([...review.items, ...review.historicalItems].map(item => item.id)).size === review.items.length + review.historicalItems.length));
  }
  function hasBlockingRejected(review) {
    if (!review) return false;
    if (Array.isArray(review.blockedRejected) && review.blockedRejected.length > 0) return true;
    return Array.isArray(review.items) && review.items.some(item =>
      item?.implementationEvidence === 'still_present_after_revoke' && Array.isArray(item.blockingRuleRefs) && item.blockingRuleRefs.length > 0);
  }
  function setReady() {
    submit.disabled = !snapshot || !active() || Boolean(blockedMessage) || hasBlockingRejected(snapshot) ||
      (snapshot.items.length > 0 && !consent?.checked);
  }
  function showReview(review) {
    snapshot = review;
    consent = null;
    reviewSection.replaceChildren();
    if (!review.items.length) {
      const line = el('div', '', 'ke-clear');
      line.append(el('span', '✓', 'ke-clear-icon'), el('div', tr('当前没有需要确认的暂定事项', 'No provisional decisions need confirmation')));
      reviewSection.append(line);
    } else {
      const head = el('div', '', 'ke-review-head');
      head.append(el('span', tr('生成前请确认', 'CONFIRM BEFORE GENERATING'), 'ke-eyebrow'),
        el('h3', tr('核对当前原型和暂定事项', 'Review the prototype and provisional decisions')),
        el('p', tr('以下是记录过的建议和决定，请对照当前原型核对。不符合你的意思，可以返回对话修改。',
          'These are recorded suggestions and decisions. Compare them with the current prototype; return to chat to change anything incorrect.')),
        el('p', tr('未单独核验的建议不会因确认而成为你的同意、已实现功能或验收依据。',
          'Confirmation does not make an unverified suggestion your approval, an implemented feature, or an acceptance criterion.')));
      const list = el('ul', '', 'ke-defaults');
      for (const item of review.items) {
        const row = el('li', '', 'ke-default');
        const name = el('div', '', 'ke-default-name');
        name.append(el('strong', item.label));
        if (item.implementationEvidence === 'removed_from_contract' && (item.revocationRequested || item.active === false)) {
          name.append(el('span', tr('已排除（契约已移除）', 'Excluded (removed from contract)'), 'ke-tag'));
        } else if (item.attribution === 'unknown' || item.applicability === 'unknown' || item.active === false || item.revocationRequested) {
          name.append(el('span', item.attribution === 'unknown'
            ? tr('来源待核对', 'Source uncertain') : item.revocationRequested
              ? tr('关闭请求待核对', 'Close request unconfirmed')
              : tr('是否适用待核对', 'Applicability uncertain'), 'ke-uncertain'));
        } else name.append(el('span', tr('暂定', 'Provisional'), 'ke-tag'));
        if (typeof onExcludeDefault === 'function' && item.active !== false && !item.revocationRequested && item.reversible !== false) {
          const excludeBtn = button(tr('排除此项', 'Exclude item'), 'ke-exclude-btn');
          excludeBtn.dataset.testid = `ke-exclude-default-${item.id}`;
          excludeBtn.title = tr('返回对话生成变更预览以移除此项能力，采用后再重新审阅', 'Return to chat and create a change preview to remove this item before regenerating');
          excludeBtn.onclick = () => {
            if (building) return;
            close();
            onExcludeDefault(item.id);
          };
          name.append(excludeBtn);
        }
        row.append(name);
        if (item.summary && item.summary !== item.label) row.append(el('p', item.summary));
        if (item.implementationEvidence === 'still_present_after_revoke' && (item.blockingRuleRefs?.length || item.remainingRuleRefs?.length)) {
          const refs = item.blockingRuleRefs?.length ? item.blockingRuleRefs : item.remainingRuleRefs;
          const isBlocking = Boolean(item.blockingRuleRefs?.length);
          row.append(el('p', isBlocking
            ? tr(`冲突：已拒绝的行为仍在当前版本可执行（${refs.join('、')}），请先返回对话移除并采用后再生成。`,
              `Conflict: this rejected behavior is still executable (${refs.join(', ')}). Return to chat to remove and adopt before generating.`)
            : tr(`关联规则仍在当前版本中（${refs.join('、')}），请确认是否需要继续移除。`,
              `Referenced rules still exist in this version (${refs.join(', ')}); confirm whether to remove them.`),
            isBlocking ? 'ke-warning' : ''));
        }
        if (item.verification === 'unverified') row.append(el('p', tr('这条建议尚未单独核验。',
          'This suggestion has not been verified separately.')));
        if (item.implementationEvidence === 'unlinked') row.append(el('p', tr('尚无规则绑定；仅凭此不能判断当前原型是否包含此项。',
          'No rule is linked; this alone does not establish whether the prototype contains it.')));
        else if (['declared_in_contract', 'partially_declared'].includes(item.implementationEvidence)) row.append(el('p', tr('关联规则不代表整条建议已实现，请对照原型核对。',
          'A linked rule does not establish that the entire suggestion is implemented; check the prototype.')));
        for (const prior of item.previousSuggestions ?? []) {
          row.append(el('p', `${tr('之前的建议', 'Earlier suggestion')} ${prior.label}${prior.summary ? ` · ${prior.summary}` : ''}${prior.revocationRequested ? ` · ${tr('曾请求关闭，落实待核对', 'Close requested; implementation unconfirmed')}` : ''}`));
        }
        list.append(row);
      }
      const blockingConflicts = Array.isArray(review.blockedRejected) && review.blockedRejected.length > 0
        ? review.blockedRejected
        : review.items.filter(item => item.implementationEvidence === 'still_present_after_revoke' && item.blockingRuleRefs?.length)
          .map(item => ({ id: item.id, label: item.label, ruleRefs: item.blockingRuleRefs }));
      if (blockingConflicts.length > 0) {
        const blocker = el('div', '', 'ke-warning');
        blocker.dataset.testid = 'kernel-export-rejected-conflict';
        blocker.append(el('strong', tr('存在已拒绝但仍可执行的行为，暂不能生成应用', 'Rejected behaviors are still executable; generation is blocked')));
        blocker.append(el('p', tr(
          `以下已否决项仍保留可执行规则：${blockingConflicts.map(c => `${c.label}（${c.ruleRefs.join('、')}）`).join('；')}。请点击「返回原型」回到对话移除并采用后再生成。`,
          `These rejected items remain executable: ${blockingConflicts.map(c => `${c.label} (${c.ruleRefs.join(', ')})`).join('; ')}. Return to chat to remove and adopt before generating.`,
        )));
        reviewSection.append(blocker);
      }
      const agree = el('label', '', 'ke-agree');
      consent = document.createElement('input');
      consent.type = 'checkbox';
      consent.dataset.testid = 'kernel-export-defaults-approval';
      consent.onchange = setReady;
      agree.append(consent, el('span', tr('我已核对当前原型中实际存在的业务范围和暂定事项，同意按当前工作版生成应用。',
        'I reviewed the business scope and provisional decisions actually present in the current prototype, and agree to generate from this working version.')));
      reviewSection.append(head, list, agree);
    }
    if (review.historicalItems?.length) {
      const history = el('details', '', 'ke-history');
      history.dataset.testid = 'kernel-export-historical-suggestions';
      history.append(el('summary', tr('未带入本次应用的历史建议', 'Earlier suggestions not carried into this application')));
      const note = el('p', tr('这些建议保留在历史中，与后来采用的业务规则不一致，不属于上面的确认范围。',
        'These earlier suggestions conflict with later adopted rules and are not part of the confirmation above.'));
      const list = el('ul', '', 'ke-defaults');
      for (const item of review.historicalItems) {
        const row = el('li', '', 'ke-default');
        const version = item.relevance.changedVersion;
        row.append(el('strong', item.label));
        if (item.summary && item.summary !== item.label) row.append(el('p', item.summary));
        if (Number.isSafeInteger(version)) row.append(el('p', tr(`自 V${version} 起采用的规则与此建议不一致。`,
          `The rule adopted in V${version} conflicts with this earlier suggestion.`)));
        list.append(row);
      }
      history.append(note, list);
      reviewSection.append(history);
    }
    setReady();
  }
  function failReview(message) {
    snapshot = consent = null;
    submit.disabled = true;
    reviewSection.replaceChildren(el('p', message, 'ke-error'));
    if (!blockedMessage && active()) {
      const retry = button(tr('重新获取审阅', 'Reload review'), 'ke-retry');
      retry.onclick = loadReview;
      reviewSection.append(retry);
    }
  }
  async function getReview() {
    const result = await requestReview({ ...deliveryBase, reviewOnly: true });
    if (!validReview(result?.deliveryReview)) throw Object.assign(new Error('INVALID_REVIEW'), { code: 'INVALID_REVIEW' });
    return result.deliveryReview;
  }
  async function loadReview() {
    snapshot = consent = null;
    submit.disabled = true;
    status.textContent = '';
    if (blockedMessage) {
      reviewSection.replaceChildren();
      return;
    }
    if (!active()) {
      failReview(tr('当前版本或预览已变化，请返回工作台后重新审阅。', 'The version or preview changed. Return to the workspace and review again.'));
      return;
    }
    const sequence = ++requestSequence;
    reviewSection.replaceChildren(el('p', tr('正在读取当前版本…', 'Loading the current version…'), 'ke-loading'));
    try {
      const review = await getReview();
      if (closed || !dialog.isConnected || sequence !== requestSequence) return;
      if (!active()) throw Object.assign(new Error('STALE_BASE'), { code: 'STALE_BASE' });
      showReview(review);
    } catch (error) {
      if (closed || !dialog.isConnected || sequence !== requestSequence) return;
      failReview(['STALE_BASE', 'PREVIEW_ACTIVE', 'UNIMPLEMENTED_CHANGE'].includes(error?.code)
        ? tr('当前版本或待处理事项已变化，请返回工作台后重新审阅。', 'The version or pending work changed. Return to the workspace and review again.')
        : tr('无法读取审阅内容，尚未开始生成。请检查连接后重试。', 'Could not load the review. Generation has not started. Check the connection and retry.'));
    }
  }
  function acceptanceText(result) {
    const evidence = result.deliveryEvidence?.acceptance;
    const state = evidence?.status ?? result.acceptance?.status ??
      (result.acceptance?.passed === true ? 'passed' : result.acceptance?.passed === false ? 'failed' : 'not_checked');
    if (state === 'passed' && evidence?.basis === 'no_business_scenarios') return tr(
      '自动检查已运行，但没有可执行的业务场景，不能据此认定业务验收通过。',
      'Automated checks ran without executable business scenarios; this does not establish business acceptance.');
    if (state === 'passed' && evidence?.basis === 'same_source') return tr(
      '同源自动检查已通过，不能代替独立验收。',
      'Same-source automated checks passed; they do not replace independent acceptance.');
    if (state === 'passed') return tr('自动检查已通过。本次结果未提供独立验收记录。',
      'Automated checks passed. This result does not provide an independent acceptance record.');
    if (state === 'failed') return tr('自动检查未通过，请查看交付详情并修正后再使用。',
      'Automated checks failed. Review delivery details and correct the issue before use.');
    if (state === 'blocked') return tr('自动检查未完成，请查看交付详情。',
      'Automated checks could not be completed. Review the delivery details.');
    return tr('尚无自动检查结果，请在使用前安排验收。', 'No automated check result is available. Arrange acceptance before use.');
  }
  function showResult(result, selectedMethod) {
    reviewAuthNote.hidden = selectedMethod !== 'kernel-native';
    title.textContent = tr('应用已生成', 'App generated') + ` · V${result.number}`;
    const resultBody = el('section', '', 'ke-result');
    const outcome = el('div', '', 'ke-result-lead');
    outcome.append(el('span', '✓', 'ke-result-icon'), el('div', '', 'ke-result-copy'));
    outcome.lastChild.append(el('h3', tr('交付包已准备好', 'Delivery package ready')),
      el('p', tr('这是本机生成的应用，部署无记录。试用记录没有带入。',
        'The app was generated locally; deployment is not recorded. Trial records were not copied.')));
    const checks = el('div', '', 'ke-checks');
    checks.append(el('strong', tr('检查结果', 'Check result')), el('p', acceptanceText(result)));
    resultBody.append(outcome, checks);

    if (deliveryAction && result.releaseId) {
      const setup = el('details', '', 'ke-setup');
      setup.append(el('summary', tr('首次使用 · 创建本地账号', 'First use · create a local account')));
      const form = el('div', '', 'ke-account');
      const field = (name, type) => {
        const label = el('label', '', 'ke-field');
        const input = document.createElement('input');
        input.type = type;
        input.autocomplete = type === 'password' ? 'new-password' : 'off';
        label.append(el('span', name), input);
        return { label, input };
      };
      const login = field(tr('账号名', 'Login'), 'text');
      const password = field(tr('密码（至少 4 位）', 'Password (4+ characters)'), 'password');
      const roles = Array.isArray(current.contract?.roles) ? current.contract.roles : [];
      const role = select(tr('角色', 'Role'), '', [
        ...(roles.length > 1 ? [['__all__', tr('全部角色', 'All roles')]] : []),
        ...roles.map(value => [value, value]),
      ]);
      const create = button(tr('创建账号', 'Create account'), 'btn ghost');
      const message = el('p', '', 'ke-account-message');
      message.setAttribute('role', 'status');
      create.onclick = async () => {
        create.disabled = true;
        message.textContent = tr('正在创建账号…', 'Creating account…');
        try {
          const value = await deliveryAction({ action: 'createAccount', releaseId: result.releaseId,
            login: login.input.value.trim(), password: password.input.value,
            roles: role.input.value === '__all__' ? roles : role.input.value ? [role.input.value] : [] });
          password.input.value = '';
          message.textContent = tr(`账号 ${value.login} 已创建。`, `Account ${value.login} created.`);
        } catch (error) {
          message.textContent = error.message || tr('创建失败，请检查输入后重试。', 'Could not create account. Check the input and retry.');
        } finally { create.disabled = false; }
      };
      form.append(login.label, password.label, role.label, create, message);
      setup.append(form);
      resultBody.append(setup);
      const run = el('div', '', 'ke-run');
      const start = button(tr('启动本机应用', 'Start local app'), 'btn primary');
      start.dataset.testid = 'kernel-export-start-app';
      const open = el('a', tr('打开应用 ↗', 'Open app ↗'));
      open.target = '_blank';
      open.rel = 'noopener noreferrer';
      open.hidden = true;
      start.onclick = async () => {
        start.disabled = true;
        start.textContent = tr('正在启动…', 'Starting…');
        try {
          const runtime = await deliveryAction({ action: 'start', releaseId: result.releaseId });
          open.href = runtime.url;
          open.hidden = false;
          start.textContent = tr('应用已在本机运行', 'App running locally');
          onAppStarted?.(runtime);
          window.open(runtime.url, '_blank', 'noopener');
        } catch (error) {
          start.disabled = false;
          start.textContent = tr('重试启动', 'Retry start');
          status.textContent = error.message || tr('启动失败，请重试。', 'Could not start. Try again.');
        }
      };
      run.append(start, open);
      resultBody.append(run);
    }
    const details = el('details', '', 'ke-business');
    details.append(el('summary', tr('交付包位置与技术详情', 'Package location and technical details')));
    if (typeof result.directory === 'string') details.append(el('strong', tr('应用目录', 'Application directory')), el('code', result.directory));
    if (typeof result.start === 'string') details.append(el('strong', tr('启动命令', 'Start command')), el('code', result.start));
    resultBody.append(details);
    body.replaceChildren(resultBody);
    status.textContent = '';
    submit.remove();
  }
  submit.onclick = async () => {
    if (submit.disabled || !snapshot) return;
    if (!active()) {
      failReview(tr('当前版本或预览已变化，请返回工作台后重新审阅。', 'The version or preview changed. Return to the workspace and review again.'));
      return;
    }
    const reviewed = snapshot;
    if (reviewed.items.length && !consent?.checked) return;
    const choice = { harness: selectedHarness, strategy: strategy.input.value,
      executionMode: selectedHarness === 'deepseek-harness' ? execution.input.value : 'single-guided',
      customPrompt: selectedHarness === 'deepseek-harness' ? custom.value.trim() : '' };
    building = true;
    submit.disabled = back.disabled = true;
    options.inert = business.inert = true;
    if (consent) consent.disabled = true;
    status.textContent = tr('正在核对审阅内容…', 'Checking the review…');
    try {
      // A second read detects changes while the dialog was open. The server is
      // responsible for enforcing the same binding atomically at export time.
      const latest = await getReview();
      if (!dialog.isConnected || !dialog.open || !active() || latest.digest !== reviewed.digest) {
        throw Object.assign(new Error('STALE_REVIEW'), { code: 'STALE_REVIEW' });
      }
      status.textContent = tr('正在生成交付包并运行检查，请稍候…', 'Generating the delivery package and running checks…');
      const result = await confirm({ ...deliveryBase, confirmed: true,
        defaultsApproval: { confirmed: true, version: reviewed.version, hash: reviewed.hash,
          reviewDigest: reviewed.digest, ...(reviewed.confirmationScope && { confirmationScope: reviewed.confirmationScope }),
          reviewedIds: reviewed.items.map(item => item.id) },
        harnessId: choice.harness, strategy: choice.strategy,
        executionMode: choice.executionMode, customPrompt: choice.customPrompt, runAcceptance: true });
      snapshot = consent = null;
      showResult(result, choice.harness);
    } catch (error) {
      const stale = ['STALE_BASE', 'STALE_REVIEW', 'EXPORT_DEFAULT_REVIEW_REQUIRED', 'PREVIEW_ACTIVE', 'UNIMPLEMENTED_CHANGE'].includes(error?.code);
      failReview(stale
        ? tr('审阅内容已变化，本次确认已失效。请重新获取并核对。', 'The review changed and this confirmation expired. Reload and review again.')
        : tr('生成未完成，本次确认已失效。请检查交付记录和连接后重新审阅。', 'Generation did not complete and this confirmation expired. Check delivery records and the connection before reviewing again.'));
      status.textContent = error?.message && !['STALE_REVIEW', 'INVALID_REVIEW'].includes(error.message) ? error.message : '';
    } finally {
      building = false;
      options.inert = business.inert = false;
      if (consent) consent.disabled = false;
      back.disabled = false;
      back.focus();
    }
  };

  document.body.append(dialog);
  trigger?.setAttribute('aria-expanded', 'true');
  dialog.showModal();
  back.focus();
  void loadReview();
}
