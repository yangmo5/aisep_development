import { independentStatus } from '../independent-status.js';
import { understanding } from './kernel-understanding.js';

// Stage 4 Release Review Modal (Track A Kernel Isomorphic + Track B Coding Harness Handoff).
// Keeping the prototype mounted preserves form input.
export function reviewKernelExport({
  kernel,
  hash,
  tr,
  trigger,
  confirm,
  deliveryAction,
  onAppStarted,
  harnesses = [],
  active,
  developer = false,
  renderUnderstanding = understanding,
}) {
  const { current, history, session } = kernel;
  const el = (tag, text, cls) => {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (cls) element.className = cls;
    return element;
  };

  const dshAdapter = harnesses.find((h) => h.id === 'deepseek-harness');
  const dshAvailable = dshAdapter?.status === 'active';

  const dialog = el('dialog', '', 'kernel-export');
  dialog.dataset.testid = 'kernel-export-review';
  dialog.setAttribute('aria-labelledby', 'kernel-export-title');

  const title = el('h2', tr('生成应用', 'Generate app') + ` · V${current.number}`);
  title.id = 'kernel-export-title';

  const body = el('div');

  const contents = el('section', '', 'kernel-export-contents');
  contents.append(
    el('h3', tr('交付方式与规格交接', 'Delivery track & spec handoff')),
    el('p', tr(
      '将当前已验证的 8 元组规格打包为 aisep-handoff/1 交接包，生成独立桌面 Web 应用并自动执行黑盒验收。首次启动为空库，不含试用记录。',
      'Packages the verified 8-tuple spec into an aisep-handoff/1 bundle, builds a standalone desktop web app, and runs black-box acceptance automatically. Starts with an empty database.',
    )),
  );

  // Track selector (Track A default + Track B DeepSeek Harness + reserved planned slots)
  const trackGroup = el('div', '', 'ke-track-group');
  trackGroup.style.cssText = 'display:grid;gap:8px;margin:10px 0 12px;';

  let selectedHarness = dshAvailable ? 'deepseek-harness' : 'kernel-native';
  let selectedStrategy = 'full-stack-spec';
  let selectedExecutionMode = 'single-guided';

  const makeTrackOption = ({ id, name, desc, checked, disabled = false, badge = '' }) => {
    const label = document.createElement('label');
    label.style.cssText = 'display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border:1px solid var(--border,#e5e7eb);border-radius:10px;cursor:' + (disabled ? 'not-allowed' : 'pointer') + ';opacity:' + (disabled ? '0.6' : '1') + ';background:var(--surface,#fff);';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'aisep-delivery-harness';
    radio.value = id;
    radio.checked = checked;
    radio.disabled = disabled;
    radio.style.cssText = 'width:16px;min-width:16px;height:16px;min-height:16px;flex:none;margin:3px 0 0;padding:0;accent-color:#2563eb;';
    const info = el('div');
    info.style.cssText = 'display:flex;flex-direction:column;gap:2px;flex:1;';
    const head = el('div');
    head.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;';
    head.append(el('strong', name));
    if (badge) {
      const b = el('span', badge);
      b.style.cssText = 'font-size:11px;padding:1px 6px;border-radius:999px;background:rgba(37,99,235,.08);color:#2563eb;font-weight:600;';
      head.append(b);
    }
    const sub = el('span', desc);
    sub.style.cssText = 'font-size:12px;color:var(--muted,#64748b);';
    info.append(head, sub);
    label.append(radio, info);
    return { label, radio };
  };

  const trackB = makeTrackOption({
    id: 'deepseek-harness',
    name: tr('DeepSeek Harness 商业正式生成', 'DeepSeek Harness Commercial App Build'),
    desc: dshAvailable
      ? tr('交付 8 元组规格包由 DeepSeek Harness 自由编写简洁大方的商业级完整应用，完工后由 AISEP 黑盒验收卡底线。', 'Hands off the 8-tuple spec to DeepSeek Harness to build a clean commercial app gated by AISEP black-box acceptance.')
      : tr('需本机安装 DeepSeek Harness 与有效 API Key（当前未检测到完整运行环境）。', 'Requires local DeepSeek Harness runtime and API key.'),
    checked: dshAvailable,
    disabled: !dshAvailable,
    badge: dshAvailable ? tr('推荐 · 正式交付', 'Recommended') : tr('未就绪', 'Unavailable'),
  });

  const trackA = makeTrackOption({
    id: 'kernel-native',
    name: tr('极速导出原型副本（0 Token）', 'Instant Prototype Copy Export (0 Token)'),
    desc: tr('毫秒级打包当前原型为独立 Node 24 + SQLite 应用并自动跑完黑盒验收，适合快速本地试运行。', 'Zero-token instant standalone export of the current prototype with automatic black-box acceptance.'),
    checked: !dshAvailable,
    badge: tr('秒级可用', 'Instant'),
  });

  const trackBConfig = el('div');
  trackBConfig.style.cssText = `display:${dshAvailable ? 'flex' : 'none'};margin:2px 0 4px 26px;padding:10px 12px;border-radius:8px;background:var(--surface-subtle,#f8fafc);border:1px solid var(--border,#e5e7eb);gap:8px;flex-direction:column;`;

  const stratLabel = el('div', tr('工程生成策略', 'Build Strategy'));
  stratLabel.style.cssText = 'font-size:12px;font-weight:600;';
  const stratSelect = document.createElement('select');
  stratSelect.style.cssText = 'padding:6px 8px;border:1px solid var(--border,#d1d5db);border-radius:6px;font-size:12px;background:#fff;';
  stratSelect.innerHTML = `
    <option value="full-stack-spec" selected>${tr('按 8 元组规格自由重写（推荐 · 简洁大方商业级成品）', 'Full-stack spec rewrite (Recommended · Clean commercial app)')}</option>
    <option value="kernel-backed">${tr('内核保底 + 仅定制前端与扩展', 'Kernel-backed + custom UI/extensions only')}</option>
  `;
  stratSelect.onchange = () => { selectedStrategy = stratSelect.value; };

  const modeLabel = el('div', tr('任务编排调度模式', 'Task Dispatch Mode'));
  modeLabel.style.cssText = 'font-size:12px;font-weight:600;';
  const modeSelect = document.createElement('select');
  modeSelect.dataset.testid = 'kernel-export-execution-mode';
  modeSelect.style.cssText = 'padding:6px 8px;border:1px solid var(--border,#d1d5db);border-radius:6px;font-size:12px;background:#fff;';
  modeSelect.innerHTML = `
    <option value="single-guided" selected>${tr('单会话按编译工作流自主交付（快速稳定）', 'Single-session guided build (fast & cohesive)')}</option>
    <option value="workflow-dag">${tr('Module C 任务契约 DAG 分波编排（论文式 24 严格准入）', 'Module C Task-DAG wave dispatch (Paper Eq. 24)')}</option>
  `;
  modeSelect.onchange = () => { selectedExecutionMode = modeSelect.value; };

  const customInput = document.createElement('textarea');
  customInput.rows = 2;
  customInput.placeholder = tr('可选：补充给 DeepSeek Harness 的视觉风格或定制需求（默认简洁大方、零多余装饰）', 'Optional: visual or functional instructions for DeepSeek Harness');
  customInput.style.cssText = 'width:100%;box-sizing:border-box;padding:6px 8px;border:1px solid var(--border,#d1d5db);border-radius:6px;font-size:12px;font-family:inherit;resize:vertical;';
  trackBConfig.append(stratLabel, stratSelect, modeLabel, modeSelect, customInput);

  const syncTrack = () => {
    selectedHarness = trackB.radio.checked ? 'deepseek-harness' : 'kernel-native';
    trackBConfig.style.display = selectedHarness === 'deepseek-harness' ? 'flex' : 'none';
  };
  trackA.radio.onchange = syncTrack;
  trackB.radio.onchange = syncTrack;

  trackGroup.append(trackB.label, trackBConfig, trackA.label);
  contents.append(trackGroup);

  const engineering = el('details', '', 'kernel-export-engineering');
  engineering.open = developer;
  engineering.append(
    el('summary', tr('工程详情', 'Engineering details')),
    el('strong', tr('契约哈希 · SHA-256', 'Contract hash · SHA-256')),
    el('code', hash),
    el('p', tr('交接包位于 handoff/HANDOFF.md，黑盒验收脚本位于 tests/acceptance.mjs。', 'Spec bundle is at handoff/HANDOFF.md and acceptance gate is tests/acceptance.mjs.')),
  );

  const business = renderUnderstanding(current, tr, history.at(-1), false, { review: developer });
  body.append(contents, ...(developer ? [engineering, business] : [business, engineering]));

  const { unresolved } = independentStatus(current.verification);
  if (unresolved) {
    const warning = el('p', tr('仍有规则未对齐，随包验收会报告未通过。', 'Some rules remain unresolved. The packaged acceptance tests will report a failure.'));
    warning.id = 'kernel-export-warning';
    dialog.setAttribute('aria-describedby', warning.id);
    dialog.append(warning);
  }

  const actions = el('footer');
  const back = el('button', tr('返回原型', 'Back to prototype'), 'btn ghost');
  back.onclick = close;
  const submit = el('button', tr('确认生成应用', 'Confirm & Generate App'), 'btn primary');
  submit.dataset.testid = 'kernel-export-confirm';
  const status = el('p');
  status.setAttribute('role', 'status');
  actions.append(back, submit);
  dialog.prepend(title);
  dialog.append(body, status, actions);

  function close() {
    dialog.close();
    dialog.remove();
    trigger?.setAttribute('aria-expanded', 'false');
    trigger?.focus();
  }
  dialog.oncancel = (event) => {
    event.preventDefault();
    if (!back.disabled) close();
  };

  submit.onclick = async () => {
    if (submit.disabled) return;
    if (!active()) {
      status.textContent = tr('当前版本已变更，请返回并重新审阅。', 'The version changed. Return and review again.');
      return;
    }
    submit.disabled = back.disabled = true;
    status.textContent = selectedHarness === 'deepseek-harness'
      ? tr('正在导出交接包并调用 DeepSeek Harness 工程交付与独立验收…', 'Exporting handoff bundle and running DeepSeek Harness + acceptance gate…')
      : tr('正在生成独立应用并自动执行黑盒验收…', 'Generating standalone app and running black-box acceptance…');
    try {
      const result = await confirm({
        method: 'export',
        session,
        number: current.number,
        hash,
        confirmed: true,
        harnessId: selectedHarness,
        strategy: selectedStrategy,
        executionMode: selectedHarness === 'deepseek-harness' ? selectedExecutionMode : 'single-guided',
        customPrompt: selectedHarness === 'deepseek-harness' ? customInput.value.trim() : '',
        runAcceptance: true,
      });

      const acc = result.acceptance;
      const passed = acc ? acc.passed : true;
      title.textContent = (passed ? tr('应用已生成并通过验收', 'App generated & verified') : tr('应用已生成（验收未通过）', 'App generated (acceptance failed)')) + ` · V${result.number}`;

      const summaryBox = el('div');
      summaryBox.style.cssText = 'display:grid;gap:10px;';

      // Acceptance badge card
      const badgeCard = el('div');
      badgeCard.style.cssText = `padding:10px 12px;border-radius:10px;border:1px solid ${passed ? '#bbf7d0' : '#fecaca'};background:${passed ? '#f0fdf4' : '#fef2f2'};color:${passed ? '#166534' : '#991b1b'};font-size:13px;`;
      if (acc?.report) {
        const qc = acc.report.qualityContracts;
        const qcText = qc && qc.total > 0
          ? tr(
              ` · 质量契约 K ${qc.passedCount}/${qc.total} 通过（P95 ${qc.telemetry?.httpP95Ms ?? '-'}ms）`,
              ` · Quality K ${qc.passedCount}/${qc.total} passed (P95 ${qc.telemetry?.httpP95Ms ?? '-'}ms)`,
            )
          : '';
        badgeCard.textContent = passed
          ? tr(
              `✓ AISEP 黑盒验收通过：${acc.report.scenarios} 组契约场景（${acc.report.steps} 步）+ ${acc.report.independentScenarios ?? 0} 组独立场景（${acc.report.independentSteps ?? 0} 步）${qcText} · 耗时 ${(acc.durationMs / 1000).toFixed(1)}s`,
              `✓ AISEP Acceptance Passed: ${acc.report.scenarios} contract (${acc.report.steps} steps) + ${acc.report.independentScenarios ?? 0} independent (${acc.report.independentSteps ?? 0} steps)${qcText} in ${(acc.durationMs / 1000).toFixed(1)}s`,
            )
          : tr(`✕ 黑盒验收未通过：${acc.error || JSON.stringify(acc.failure || {})}`, `✕ Acceptance failed: ${acc.error || JSON.stringify(acc.failure || {})}`);
      } else {
        badgeCard.textContent = tr('✓ 独立应用与 aisep-handoff/1 规格包已导出。', '✓ Standalone app & aisep-handoff/1 bundle exported.');
      }
      summaryBox.append(badgeCard);

      // 1-click Local Launch + Quick Account Setup
      if (deliveryAction && result.releaseId) {
        const launchCard = el('div');
        launchCard.style.cssText = 'padding:12px;border-radius:10px;border:1px solid var(--border,#e5e7eb);background:var(--surface-subtle,#f8fafc);display:grid;gap:10px;';
        launchCard.append(el('strong', tr('一键本地运行与建号', '1-Click Local Run & Account Setup')));

        const roles = current.contract?.roles || [];
        const acctRow = el('div');
        acctRow.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;align-items:center;';
        const loginInput = document.createElement('input');
        loginInput.placeholder = tr('账号名（如 admin）', 'Login (e.g. admin)');
        loginInput.value = 'admin';
        loginInput.style.cssText = 'padding:6px 8px;border:1px solid #d1d5db;border-radius:6px;font-size:12px;width:120px;background:#fff;';
        const passInput = document.createElement('input');
        passInput.type = 'password';
        passInput.placeholder = tr('登录密码（至少4位）', 'Password (4+ chars)');
        passInput.style.cssText = 'padding:6px 8px;border:1px solid #d1d5db;border-radius:6px;font-size:12px;width:140px;background:#fff;';
        const roleSelect = document.createElement('select');
        roleSelect.style.cssText = 'padding:6px 8px;border:1px solid #d1d5db;border-radius:6px;font-size:12px;background:#fff;';
        roleSelect.innerHTML = [
          roles.length > 1 ? `<option value="__all__">${tr('全部角色', 'All roles')} (${roles.join(', ')})</option>` : '',
          ...roles.map((r) => `<option value="${r}">${r}</option>`),
        ].join('');
        const addAcctBtn = el('button', tr('创建账号', 'Create account'), 'btn ghost');
        addAcctBtn.type = 'button';
        const acctMsg = el('span');
        acctMsg.style.cssText = 'font-size:12px;color:#0f766e;';
        addAcctBtn.onclick = async () => {
          const selectedRoles = roleSelect.value === '__all__' ? roles : [roleSelect.value];
          addAcctBtn.disabled = true;
          acctMsg.textContent = tr('创建中…', 'Creating…');
          try {
            const res = await deliveryAction({
              action: 'createAccount',
              releaseId: result.releaseId,
              login: loginInput.value.trim(),
              password: passInput.value,
              roles: selectedRoles,
            });
            acctMsg.style.color = '#166534';
            acctMsg.textContent = tr(`✓ 已创建账号 ${res.login}（${res.roles.join(' / ')}）`, `✓ Created ${res.login} (${res.roles.join(' / ')})`);
          } catch (err) {
            acctMsg.style.color = '#b91c1c';
            acctMsg.textContent = err.message || tr('建号失败', 'Failed to create account');
          } finally {
            addAcctBtn.disabled = false;
          }
        };
        acctRow.append(loginInput, passInput, roleSelect, addAcctBtn);
        launchCard.append(acctRow, acctMsg);

        const runRow = el('div');
        runRow.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;';
        const startBtn = el('button', tr('启动并打开正式应用', 'Start & Open App'), 'btn primary');
        startBtn.type = 'button';
        startBtn.dataset.testid = 'kernel-export-start-app';
        const openLink = document.createElement('a');
        openLink.target = '_blank';
        openLink.rel = 'noopener noreferrer';
        openLink.style.cssText = 'display:none;font-size:12px;font-weight:600;color:#2563eb;text-decoration:underline;';
        startBtn.onclick = async () => {
          startBtn.disabled = true;
          startBtn.textContent = tr('启动中…', 'Starting…');
          try {
            const rt = await deliveryAction({ action: 'start', releaseId: result.releaseId });
            openLink.href = rt.url;
            openLink.textContent = tr(`打开正式应用 (${rt.url})`, `Open App (${rt.url})`);
            openLink.style.display = 'inline';
            startBtn.textContent = tr('已运行', 'Running');
            onAppStarted?.(rt);
            window.open(rt.url, '_blank', 'noopener');
          } catch (err) {
            startBtn.disabled = false;
            startBtn.textContent = tr('重试启动', 'Retry Start');
            status.textContent = err.message || tr('启动失败', 'Failed to start app');
          }
        };
        runRow.append(startBtn, openLink);
        launchCard.append(runRow);
        summaryBox.append(launchCard);
      }

      const detailBox = el('details');
      detailBox.append(
        el('summary', tr('目录路径与命令行参考', 'Directory & CLI details')),
        el('strong', tr('应用目录', 'Application directory')),
        el('code', result.directory),
        el('strong', tr('启动服务', 'Start server')),
        el('code', result.start),
        el('strong', tr('独立验收', 'Run acceptance tests')),
        el('code', result.acceptance),
      );
      summaryBox.append(detailBox);

      body.replaceChildren(summaryBox);
      status.textContent = passed
        ? tr('交付包已生成并通过黑盒验收。建议先建一个本地账号，再点击「启动并打开正式应用」。', 'Generated and verified. Create a local account, then click Start & Open App.')
        : tr('应用已导出，但独立验收存在未通过项，请到开发者版「交付」查看详情。', 'Exported with acceptance failures. Inspect Developer Mode Delivery for details.');
      submit.remove();
    } catch (error) {
      submit.disabled = false;
      status.textContent = error.message || tr('生成失败，请返回后重试。', 'Could not generate app. Return and retry.');
    } finally {
      back.disabled = false;
      back.focus();
    }
  };

  document.body.append(dialog);
  trigger?.setAttribute('aria-expanded', 'true');
  dialog.showModal();
  back.focus();
}
