
/* ============================================================
   P11-Lite render part A — shared helpers, top bar, banner,
   Block A (requirement / semantic plan).
   No template literals (build keeps sources string-friendly).
   ============================================================ */

function tipBtn(key, label) {
  return '<button class="tip-btn" type="button" data-tip="' + esc(key) + '" aria-label="' + esc(label || '口径说明') + '">ⓘ</button>';
}

function dotFor(kind) {
  return '<span class="dot ' + esc(kind || 'notexec') + '"></span>';
}

function renderAll() {
  renderBanner();
  renderTop();
  renderPanels();
  renderMobileTabs();
  if (state.listOpen) renderCaseList();
  if (state.sourcesOpen) renderSourcesSheet();
  if (state.tipKey) closeTip();
  measureChrome();
}

function renderBanner() {
  const el = $('#globalBanner');
  const ws = $('#workspace');
  if (!el || !ws) return;
  let banner = null;
  if (state.dataError) {
    banner = {
      kind: 'error',
      title: state.dataError.title,
      desc: state.dataError.desc,
      code: state.dataError.code,
      actions: [
        { label: '重试加载', action: 'retry' },
        state.fixture ? { label: '清除测试夹具', action: 'clear-fixture' } : null
      ].filter(Boolean)
    };
  } else if (state.dataWarn) {
    banner = {
      kind: 'warn',
      title: state.dataWarn.title,
      desc: state.dataWarn.desc,
      code: state.dataWarn.code,
      actions: [
        state.fixture ? { label: '清除测试夹具', action: 'clear-fixture' } : null
      ].filter(Boolean)
    };
  } else if (state.fixture) {
    banner = {
      kind: 'warn',
      title: '测试夹具：' + (FIXTURE_LABEL[state.fixture] || state.fixture),
      desc: '仅用于验收空态 / 错误态（fixture=' + state.fixture + '），不是真实数据快照；真实数据仍是 agent-v1/ui/prototype/p11-lite-data.json。',
      code: 'TEST-FIXTURE',
      actions: [{ label: '清除测试夹具', action: 'clear-fixture' }]
    };
  }
  if (!banner) {
    el.hidden = true;
    el.innerHTML = '';
    ws.classList.add('no-banner');
    ws.classList.remove('has-banner');
    return;
  }
  ws.classList.remove('no-banner');
  ws.classList.add('has-banner');
  el.hidden = false;
  el.className = 'global-banner' + (banner.kind === 'warn' ? ' is-warn' : '');
  const acts = banner.actions.map(function (a) {
    return '<button class="btn small" type="button" data-action="' + a.action + '">' + esc(a.label) + '</button>';
  }).join('');
  el.innerHTML = '<span class="gb-icon" aria-hidden="true">' + (banner.kind === 'warn' ? '⚠' : '!') + '</span>' +
    '<div class="gb-main"><div class="gb-title">' + esc(banner.title) + ' <span class="error-code">' + esc(banner.code || '') + '</span></div>' +
    '<div class="gb-text">' + esc(banner.desc) + '</div></div>' +
    (acts ? '<div class="gb-actions">' + acts + '</div>' : '');
}

function coverageText() {
  const pub = (state.data && state.data.cases || []).filter(function (c) { return c.split === 'public'; }).length;
  const dev = (state.data && state.data.cases || []).filter(function (c) { return c.split === 'dev'; }).length;
  return { pub: pub, dev: dev, pubTotal: 30, devTotal: 15 };
}

function renderTop() {
  const c = currentCase();
  const cov = coverageText();
  const triggerId = $('#caseTriggerId');
  const triggerTitle = $('#caseTriggerTitle');
  const triggerSplit = $('#caseTriggerSplit');
  if (triggerId) {
    triggerId.textContent = c ? c.id : (state.caseError === 'sealed' ? '封存 held-out' : '未选择 case');
  }
  if (triggerTitle) {
    triggerTitle.textContent = c ? c.area : (state.caseError === 'sealed' ? '不在工作台开放范围' : '选择 case');
  }
  if (triggerSplit) {
    triggerSplit.innerHTML = c ? chipFor(splitText(c.split), c.split === 'dev' ? 'neutral' : 'accent') : '';
  }
  const covEl = $('#coverage');
  if (covEl) {
    covEl.innerHTML = 'Lite <b>' + (state.data ? (state.data.cases || []).length : 0) + '</b> case · 公开 <b>' + cov.pub + '/' + cov.pubTotal + '</b> · dev <b>' + cov.dev + '/' + cov.devTotal + '</b>';
  }
  const prev = $('#prevCase');
  const next = $('#nextCase');
  if (prev && next) {
    const enabled = !!c;
    prev.disabled = !enabled;
    next.disabled = !enabled;
    if (c) {
      const list = casesForSplit(c.split);
      const idx = list.findIndex(function (x) { return x.id === c.id; });
      prev.disabled = idx <= 0;
      next.disabled = idx < 0 || idx >= list.length - 1;
    }
  }
  const aMeta = $('#aHeadMeta');
  if (aMeta) {
    aMeta.innerHTML = c ? chipFor(splitText(c.split), c.split === 'dev' ? 'neutral' : 'accent') : '';
  }
  const bMeta = $('#bHeadMeta');
  if (bMeta) bMeta.innerHTML = c ? gapToggleHtml() : '';
  const cMeta = $('#cHeadMeta');
  if (cMeta) cMeta.innerHTML = c ? gapToggleHtml() : '';
  const aCount = $('#aCount');
  if (aCount) aCount.textContent = '';
  const bCount = $('#bCount');
  if (bCount) {
    const v = c ? effectiveCase(c) : null;
    bCount.textContent = v && v.compat ? fmt(v.compat.value, 3) : (c ? '无快照' : '');
  }
  const cCount = $('#cCount');
  if (cCount) cCount.textContent = c ? '缺口 ' + caseGaps(effectiveCase(c)).length : '';
  const ws = $('#workspace');
  if (ws) ws.setAttribute('data-view', state.view);
}

function gapToggleHtml() {
  const c = effectiveCase(currentCase());
  const n = c ? caseGaps(c).length : 0;
  return '<button class="gap-toggle" type="button" data-action="toggle-gap" aria-pressed="' + String(state.gapOnly) + '" title="本 case 缺口 ' + n + ' 条（不含固定证据缺口）；固定披露 5 条始终显示">' +
    '<span>只看缺口</span><span class="badge">' + n + '</span></button>';
}

function renderMobileTabs() {
  const c = effectiveCase(currentCase());
  const n = c ? caseGaps(c).length : 0;
  const labels = {
    A: 'A 需求 / plan',
    B: 'B 绑定 / 兼容',
    C: 'C 证据 / 缺口' + (c ? ' <span class="mt-badge">' + n + '</span>' : '')
  };
  $$('#mobileTabs [data-view-btn]').forEach(function (btn) {
    const v = btn.getAttribute('data-view-btn');
    btn.setAttribute('aria-selected', String(v === state.view));
    btn.innerHTML = labels[v];
  });
  const ws = $('#workspace');
  if (ws) ws.setAttribute('data-view', state.view);
  const drawerBtn = $('#drawerBtn');
  if (drawerBtn) drawerBtn.setAttribute('aria-expanded', String(state.drawerOpen));
}

/* ---------------------------------------------------------------- error / empty shells */
function stateBlock(icon, title, desc, actionsHtml) {
  const out = [];
  out.push('<div class="state-block">');
  out.push('<div class="state-icon" aria-hidden="true">' + esc(icon) + '</div>');
  out.push('<div class="state-title">' + esc(title) + '</div>');
  out.push('<div class="state-desc">' + desc + '</div>');
  if (actionsHtml) out.push('<div class="state-actions">' + actionsHtml + '</div>');
  out.push('</div>');
  return out.join('');
}

function errorPanelHtml() {
  if (!state.dataError) return '';
  return '<div class="error-block"><div class="eb-title">⚠ ' + esc(state.dataError.title) + ' <span class="error-code">' + esc(state.dataError.code || '') + '</span></div>' +
    '<div class="eb-desc">' + esc(state.dataError.desc) + '</div></div>';
}

function renderPanels() {
  const A = $('#panelA');
  const B = $('#panelB');
  const C = $('#panelC');
  if (!A || !B || !C) return;

  if (state.dataError) {
    const coverage = '<p class="src">Lite 覆盖：公开 4/30 · dev 2/15；held-out 仅聚合披露。</p>';
    const err = errorPanelHtml();
    A.innerHTML = err + stateBlock('⛔', '数据快照不可用', '四联口径与全局固定披露仍显示；A/B/C 不展示任何 case 数字（不静默 fallback）。' + coverage, '<button class="btn small" type="button" data-action="retry">重试加载</button>');
    B.innerHTML = err + stateBlock('⛔', '分数与绑定已阻断', 'E-02/E-03/E-04 均为 fail-closed：不显示旧数字、不使用 split 均值、不渲染半截绑定。', '<button class="btn small" type="button" data-action="retry">重试加载</button>');
    C.innerHTML = err + stateBlock('⛔', '本 case 证据不可用', '全局固定披露与 caveats 仍在下方；它们来自已公开 P10 报告，不依赖 case 数据。', '') + renderFixedDisclosures() + renderCaveats();
    return;
  }

  if (!state.data) {
    A.innerHTML = stateBlock('○', '无 case 数据', '内联快照未装载；请检查 p11-lite-data.json 与构建产物。', '<button class="btn small" type="button" data-action="retry">重试加载</button>');
    B.innerHTML = A.innerHTML;
    C.innerHTML = A.innerHTML + renderFixedDisclosures();
    return;
  }

  if (state.caseError === 'sealed') {
    const cl = $('#cpList');
    if (cl) cl.innerHTML = '';
    const block = stateBlock('🔒', '封存 held-out 不在工作台开放', '工作台只装载 public 4/30 + dev 2/15；held-out 仅聚合披露，不列出 case、不回显深链内容、不提供深链。', '<button class="btn small" type="button" data-action="close-sealed">返回公开 case</button>');
    A.innerHTML = block;
    B.innerHTML = block;
    C.innerHTML = block + renderFixedDisclosures();
    return;
  }

  if (state.caseError === 'unknown') {
    const block = stateBlock('?', 'case 不存在', '请求的 caseKey 不在 Lite 数据快照中（公开 4/30 · dev 2/15）。不自动选第一个 case 顶替；请从选择器重新选择。', '<button class="btn small" type="button" data-action="first-case">返回第一个 case</button><button class="btn small ghost" type="button" data-action="focus-search">打开 case 选择器</button>');
    A.innerHTML = block;
    B.innerHTML = block;
    C.innerHTML = block + renderFixedDisclosures();
    return;
  }

  const raw = currentCase();
  if (!raw) {
    A.innerHTML = stateBlock('○', '未选择 case', '从顶部选择器打开一个 public/dev case。', '<button class="btn small" type="button" data-action="focus-search">选择 case</button>');
    B.innerHTML = A.innerHTML;
    C.innerHTML = A.innerHTML + renderFixedDisclosures();
    return;
  }
  const c = effectiveCase(raw);
  A.innerHTML = renderA(c);
  B.innerHTML = renderB(c);
  C.innerHTML = renderC(c);
}

/* ---------------------------------------------------------------- Block A */
function variantTabsHtml(c) {
  const tabs = variantTabs(c);
  const out = [];
  out.push('<div class="variant-tabs" role="tablist" aria-label="说法变体">');
  tabs.forEach(function (t) {
    const active = t.id === loadedVariantId(c) || (c.split === 'public' && t.id === null);
    const attrs = t.loaded
      ? ' type="button" role="tab" aria-selected="' + String(active) + '"'
      : ' type="button" role="tab" aria-selected="false" disabled aria-disabled="true" title="' + esc(t.note) + '"';
    out.push('<button class="variant-tab' + (active ? ' is-active' : '') + '"' + attrs + '>' + esc(t.label) + '</button>');
  });
  out.push('</div>');
  if (c.split === 'dev') {
    out.push('<p class="variant-note">Lite 快照仅装载 <span class="mono">v.formal</span> 的 evaluationDraft；另外两个说法仅有 plan hash 稳定性记录（hashStableAcross），不伪装为可切换 draft。</p>');
  }
  return out.join('');
}

function renderA(c) {
  const sp = c.semanticPlan || {};
  const req = c.requirement || {};
  const draft = c.evaluationDraft || {};
  const gen = draft.generation || {};
  const val = draft.validation || {};
  const out = [];

  out.push('<div class="case-head">');
  out.push('<div class="ch-id">' + esc(c.id) + '</div>');
  out.push('<h1>' + esc(c.area || '未命名场景') + '</h1>');
  out.push('<div class="ch-badges">' + chipFor(splitText(c.split), c.split === 'dev' ? 'neutral' : 'accent') +
    chipFor(c.app && c.app.label || '未标注应用') +
    chipFor(c.profileId) +
    chipFor('dsl ' + (draft.dslVersion || '—'), 'neutral') + '</div>');
  out.push(variantTabsHtml(c));
  if (state.variantNotice) out.push('<div class="note warn" style="margin-top:8px">' + esc(state.variantNotice) + '</div>');
  out.push('<div class="ch-meta">');
  out.push('<dl class="kv"><dt>评分 draftHash</dt><dd><span class="mono" title="' + esc(draft.draftHash || '') + '">' + esc(shortHash(draft.draftHash, 14)) + '</span></dd>' +
    '<dt>plan hash</dt><dd><span class="mono" title="' + esc(sp.hash || '') + '">' + esc(shortHash(sp.hash, 14)) + '</span></dd>' +
    '<dt>生成方式</dt><dd>' + esc(genSummary(gen)) + '</dd>' +
    '<dt>validation</dt><dd>' + chipFor(val.status || '未装载', val.validated ? 'exact' : 'unknown') + '</dd></dl>');
  out.push('<dl class="kv"><dt>plan 来源</dt><dd>' + esc((sp.provenance && sp.provenance.kind) || '—') + '</dd>' +
    '<dt>plan schema</dt><dd><span class="mono">' + esc(sp.schema || '—') + '</span></dd>' +
    '<dt>hash 稳定</dt><dd>' + (sp.hashStableAcross && sp.hashStableAcross.stable ? chipFor('stable × ' + (sp.hashStableAcross.variants || 1) + ' 说法', 'exact') : chipFor('未提供', 'unknown')) + '</dd>' +
    '<dt>appDomain</dt><dd>' + esc(sp.appDomain || '未提供') + '</dd></dl>');
  out.push('</div></div>');

  out.push('<section class="sec no-rule">');
  out.push('<div class="sec-head"><div class="sec-title">需求原文 <span class="count">唯一需求来源</span></div></div>');
  out.push('<blockquote class="quote" id="requirementQuote">' + esc(req.text || '该 draft 无原文（仅结构）；不伪造需求句。') + '</blockquote>');
  out.push('<div class="quote-actions"><button class="btn small ghost" type="button" data-action="expand-requirement" aria-expanded="false">展开原文</button>' +
    '<span class="src">' + esc(req.sourcePath || '未装载 sourcePath') + ' · sha ' + esc(shortHash(req.sha256, 12)) + '</span></div>');
  out.push('<p class="note" style="margin-top:8px">数据快照未提供 clauses 结构化拆分（未提供 ≠ 无歧义）；语义计划是独立产物，见下方“被评分 draft”。</p>');
  out.push('</section>');

  out.push('<section class="sec">');
  out.push('<div class="sec-head"><div class="sec-title">语义计划 · 七构造 与 Binding 契约</div><span class="sec-note">点击行定位 B 块</span></div>');
  out.push('<p class="sec-note" style="margin:-4px 0 8px">plan 来自 ' + esc((sp.provenance && sp.provenance.kind) || '—') + '；public 的 plan 与 P10 评分的 P6 draft 是不同产物，未混算。</p>');
  out.push('<div class="construct-table">');
  out.push(constructRowsHtml(c));
  out.push('</div>');
  out.push('<p class="src" style="margin-top:6px">plan hash <span class="mono">' + esc(sp.hash || '—') + '</span> · 来源 <span class="mono">' + esc((sp.provenance && sp.provenance.sourcePath) || '—') + '</span></p>');
  out.push('</section>');

  out.push('<section class="sec">');
  out.push('<div class="sec-head"><div class="sec-title">被评分 draft <span class="count">compat 评分对象</span></div></div>');
  out.push('<dl class="kv">' +
    '<dt>路径</dt><dd><span class="mono">' + esc(draft.path || '—') + '</span></dd>' +
    '<dt>draftHash</dt><dd><span class="mono">' + esc(shortHash(draft.draftHash, 18)) + '</span></dd>' +
    '<dt>文件 sha</dt><dd><span class="mono">' + esc(shortHash(draft.sha256, 18)) + '</span></dd>' +
    '<dt>dslVersion</dt><dd><span class="mono">' + esc(draft.dslVersion || '—') + '</span></dd>' +
    '<dt>generation</dt><dd>' + esc(gen.schema || gen.planSchema || gen.mode || '—') + ' · profile ' + esc(gen.profileId || c.profileId || '—') + ' · ' + esc(genSummary(gen)) + '</dd>' +
    '<dt>validation</dt><dd>' + esc(val.status || '未装载') + ' · validated ' + String(!!val.validated) + ' · hardGate ' + (val.hardGate ? String(val.hardGate.ok) : '—') + '</dd>' +
    '</dl>');
  if (c.split === 'public') {
    out.push('<p class="note" style="margin-top:8px">public case：semantic plan 来自 P8 公开硬复述计划（p8-plan），评分 draft 来自 P6 生成（p6-generation）——<b>不同产物</b>。dev case：plan 与 draft 同源（p9-dev）。</p>');
  } else {
    out.push('<p class="note" style="margin-top:8px">dev case：plan 来自 p9-dev 结构性语义计划，评分 draft 由同一 plan 确定性物化（llmAttempts=0）。</p>');
  }
  out.push(artifactsFold(c));
  out.push('</section>');

  out.push(renderHoles(c));
  out.push(renderBenchmark(c));
  out.push('<p class="src">本页不新增解释、不补用户没说的事实；绑定与兼容在 B 块，证据与缺口在 C 块。数据快照 ' + esc(SNAPSHOT.generatedAt || '时间未装载') + '。</p>');
  return out.join('');
}

function genSummary(gen) {
  if (!gen) return '未装载';
  if (gen.bindingPolicy) return 'policy ' + gen.bindingPolicy + ' · ' + (gen.bindingSource || 'source 未装载');
  if (gen.mode) return gen.mode + ' · llmAttempts ' + (gen.llmAttempts == null ? '—' : gen.llmAttempts) + ' · cache ' + String(!!gen.cacheUsed);
  return '未装载';
}

function artifactsFold(c) {
  const arts = c.artifacts || [];
  if (!arts.length) return '';
  const out = [];
  out.push('<details class="fold"><summary><span class="caret">▶</span>产物与哈希 <span class="fold-label">' + arts.length + ' 项</span></summary>');
  out.push('<div class="fold-body"><table class="evidence-table"><thead><tr><th>角色</th><th>路径 / sha256</th></tr></thead><tbody>');
  arts.forEach(function (a) {
    out.push('<tr><td>' + esc(a.role || '—') + '</td><td><span class="mono">' + esc(a.path || '—') + '</span><br><span class="src">sha ' + esc(a.sha256 || '—') + '</span></td></tr>');
  });
  out.push('</tbody></table></div></details>');
  return out.join('');
}

function renderHoles(c) {
  const holes = c.holes || [];
  const out = [];
  out.push('<section class="sec">');
  out.push('<div class="sec-head"><div class="sec-title">需求未决问题 <span class="count">open holes · 只读</span></div><span class="sec-note">' + holes.length + ' 条</span></div>');
  if (!holes.length) {
    out.push('<p class="note">数据快照未提供 open holes；<b>不等于需求无歧义</b>，也不等于已澄清。</p>');
  } else {
    out.push('<div class="holes">');
    holes.forEach(function (h) {
      const opts = (h.options || []).map(function (o) {
        return (o.id === h.defaultOptionId ? '<b>' + esc(o.label) + '</b>（默认）' : esc(o.label));
      }).join(' / ');
      out.push('<div class="hole"><div><b>' + esc(h.title || h.id) + '</b></div>' +
        '<div class="hole-q">' + esc(h.question || '') + '</div>' +
        (opts ? '<div class="hole-default">候选：' + opts + ' · 默认只是快照假设，不是已验证决策</div>' : '') +
        '</div>');
    });
    out.push('</div>');
  }
  out.push('</section>');
  return out.join('');
}

function renderBenchmark(c) {
  const b = c.benchmark;
  if (!b) return '';
  const out = [];
  out.push('<section class="sec">');
  out.push('<details class="fold"><summary><span class="caret">▶</span>benchmark oracle 背景 <span class="fold-label">post-hoc 参考 · 不是本 draft 的 V3/V4 证据</span></summary>');
  out.push('<div class="fold-body">');
  out.push('<dl class="bench-grid">');
  if (b.oracle) {
    out.push('<dt>oracle</dt><dd>' + esc(b.oracle.status || '—') + ' · ' + esc(b.oracle.method || '—') + '<br>' + esc(b.oracle.behavior || '') + '</dd>');
  }
  if (b.expected && b.expected.length) out.push('<dt>expected</dt><dd>' + b.expected.map(function (x) { return chipFor(x); }).join(' ') + '</dd>');
  if (b.roles && b.roles.length) out.push('<dt>roles</dt><dd>' + b.roles.map(function (x) { return '<span class="mono">' + esc(x) + '</span>'; }).join(' · ') + '</dd>');
  if (b.draftVerdict) out.push('<dt>draftVerdict</dt><dd>' + esc(b.draftVerdict) + '</dd>');
  if (b.tags && b.tags.length) out.push('<dt>tags</dt><dd>' + b.tags.map(function (x) { return '<span class="tag">' + esc(x) + '</span>'; }).join(' ') + '</dd>');
  if (b.metamorphicRefs && b.metamorphicRefs.length) out.push('<dt>metamorphic</dt><dd>' + b.metamorphicRefs.map(esc).join(' · ') + '</dd>');
  if (b.negativeRefs && b.negativeRefs.length) out.push('<dt>negative</dt><dd>' + b.negativeRefs.map(esc).join(' · ') + '</dd>');
  out.push('</dl>');
  out.push('<p class="src" style="margin-top:7px">' + esc(b.sourcePath || '') + ' · 公开/dev benchmark oracle（post-hoc 参考，不参与生成；不是本 draft 的 V3/V4 证据）。</p>');
  out.push('</div></details></section>');
  return out.join('');
}

function constructRowsHtml(c) {
  const rows = constructRows(c);
  const out = [];
  rows.forEach(function (r) {
    const attrs = r.targetDim
      ? ' data-action="scroll-dim" data-dim="' + esc(r.targetDim) + '"'
      : ' data-action="scroll-binding" data-section="' + esc(r.targetSection || 'contract') + '"';
    out.push('<button class="construct-row" type="button"' + attrs + '>');
    out.push('<span class="construct-name">' + dotFor(r.dot) + esc(r.name) + '<span class="en">' + esc(r.en) + '</span></span>');
    out.push('<span class="construct-sum">' + r.summaryHtml + (r.sub ? '<span class="sub">' + esc(r.sub) + '</span>' : '') + '</span>');
    out.push('<span class="construct-count">' + esc(r.count) + '</span>');
    out.push('<span class="construct-dot dot ' + esc(r.dot) + '" aria-hidden="true"></span>');
    out.push('</button>');
  });
  return out.join('');
}

function constructRows(c) {
  const sp = c.semanticPlan || {};
  const binding = c.binding || {};
  const contract = binding.contract || {};
  const dims = (c.compat && c.compat.dimensions) || {};
  const mean = function (k) { return dims[k] && isNum(dims[k].mean) ? dims[k].mean : null; };
  const pres = presentationRefs(c);
  const roleGroups = binding.roleGroups || [];
  const rules = binding.recordRules || [];
  const rows = [];

  const stateParts = [];
  if (sp.entities && sp.entities.length) stateParts.push('entities ' + sp.entities.join(', '));
  if (sp.model) stateParts.push('model ' + sp.model);
  if (sp.entityShape) stateParts.push('entityShape ' + sp.entityShape);
  const stateDeclared = stateParts.length > 0;
  rows.push({
    name: 'State', en: '状态/实体',
    summaryHtml: stateDeclared ? esc(stateParts.join(' · ')) : '<span class="muted">计划未提供 entities / model / entityShape</span>',
    sub: sp.appDomain ? 'appDomain ' + sp.appDomain : '',
    count: stateDeclared ? String((sp.entities || []).length || 1) + ' 实体' : '未提供',
    dot: stateDeclared ? ((binding.entityModels || []).length > 0 ? 'exact' : 'approx') : 'notexec',
    targetSection: 'entity'
  });

  const roles = sp.roles || [];
  const roleSkipped = (binding.skipped || []).some(function (s) { return s.kind === 'roles' || s.kind === 'recordRule'; });
  rows.push({
    name: 'Role', en: '角色/权限',
    summaryHtml: roles.length ? esc(roles.join('、')) : '<span class="muted">计划未提供 roles</span>',
    sub: roleGroups.length + ' 个 odooGroups · ' + rules.length + ' 条 recordRule · skipped ' + (binding.skipped || []).filter(function (s) { return s.kind === 'roles' || s.kind === 'recordRule'; }).length,
    count: roles.length + ' roles',
    dot: contract.required && contract.required.roleGroups && roleGroups.length === 0 ? 'gap' : roles.length ? (roleGroups.length ? 'exact' : 'approx') : 'notexec',
    targetSection: 'role'
  });

  const actions = sp.actions || [];
  const actMean = mean('actions');
  rows.push({
    name: 'Command', en: '动作/守卫',
    summaryHtml: actions.length ? esc(actions.join('、')) : '<span class="muted">计划未提供动作</span>',
    sub: 'plan 字段 ' + (sp.actionsField || 'actions') + (actMean !== null ? ' · compat actions mean ' + fmt(actMean, 3) : ''),
    count: actions.length + ' 动作',
    dot: actions.length ? (actMean !== null && actMean >= 0.8 ? 'exact' : 'approx') : 'notexec',
    targetDim: 'actions'
  });

  const queries = sp.queryKinds;
  rows.push({
    name: 'Query', en: '查询',
    summaryHtml: queries && queries.length ? esc(queries.join('、')) : '<span class="muted">计划未提供 queryKinds</span>',
    sub: queries && queries.length ? '' : '未提供 ≠ 不支持 ≠ not-applicable',
    count: queries && queries.length ? queries.length + ' 类' : '未提供',
    dot: queries && queries.length ? (mean('queries') !== null && mean('queries') >= 0.8 ? 'exact' : 'approx') : 'notexec',
    targetDim: 'queries'
  });

  rows.push({
    name: 'Invariant', en: '不变量',
    summaryHtml: '<span class="muted">计划未提供 invariant 字段；评估侧 configInvariants 维为近似分</span>',
    sub: mean('configInvariants') !== null ? 'configInvariants mean ' + fmt(mean('configInvariants'), 3) + '（固定 partial 口径）' : '该 case 未提供 configInvariants 维',
    count: '未提供',
    dot: 'notexec',
    targetDim: 'configInvariants'
  });

  const scenario = sp.scenario;
  rows.push({
    name: 'Scenario', en: '场景',
    summaryHtml: scenario ? esc(firstSentence(scenario, 150)) : '<span class="muted">计划未提供 scenario</span>',
    sub: '',
    count: scenario ? '1 场景' : '未提供',
    dot: scenario ? 'exact' : 'notexec',
    targetDim: 'effects'
  });

  const presGroups = {};
  pres.forEach(function (r) { presGroups[r.kind] = (presGroups[r.kind] || 0) + 1; });
  const presSummary = pres.length
    ? ['menus', 'actions', 'views', 'reports'].filter(function (k) { return presGroups[k]; }).map(function (k) { return k + ' ' + presGroups[k]; }).join(' / ') + '（评估 draft 投影）'
    : '计划与评估 draft 均未声明 presentation';
  rows.push({
    name: 'Presentation', en: '演示（V2）',
    summaryHtml: pres.length ? esc(presSummary) : '<span class="muted">' + esc(presSummary) + '</span>',
    sub: actionPresCaveat(c),
    count: pres.length + ' refs',
    dot: contract.required && contract.required.presentation && pres.length === 0 ? 'gap' : (pres.length ? 'approx' : 'notexec'),
    targetSection: 'presentation'
  });

  const okText = contract.ok ? 'ok' : contract.skipped ? 'skipped' : '未通过';
  rows.push({
    name: 'Binding', en: '契约',
    summaryHtml: '契约 ' + esc(okText) + ' · required ' + requiredSummary(contract) + ' · actual ' + actualSummary(contract),
    sub: 'bindingPolicy ' + (binding.policy || '—') + ' · 契约不是 V3/V4 执行证据',
    count: okText,
    dot: contract.ok ? 'exact' : 'gap',
    targetSection: 'contract'
  });
  return rows;
}

function actionPresCaveat(c) {
  const dims = (c.compat && c.compat.dimensions) || {};
  const d = dims.presentation;
  if (d && d.atoms > 0 && d.mean === 0) return '计分口径注意：presentation mean=0 不代表未绑定/未建模';
  if (d && d.mean === 0.65) return 'presentation 0.65 为 profile fallback/partial 口径';
  return '';
}

function requiredSummary(contract) {
  const r = contract && contract.required || {};
  return ['entityOdooModel', 'roleGroups', 'presentation', 'recordRules'].filter(function (k) { return r[k]; }).join(' / ') || '无';
}
function actualSummary(contract) {
  const a = contract && contract.actual || {};
  return 'entity ' + fmtInt(a.entityOdooModel) + ' · roles ' + fmtInt(a.roleGroups) + ' · pres ' + fmtInt(a.presentation) + ' · rules ' + fmtInt(a.recordRules);
}
