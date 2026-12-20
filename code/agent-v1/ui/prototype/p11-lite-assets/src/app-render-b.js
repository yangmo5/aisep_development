
/* ============================================================
   P11-Lite render part B — Block B (binding + compat), Block C
   (evidence + gaps), case picker, sources sheet.
   No template literals.
   ============================================================ */

/* ---------------------------------------------------------------- Block B */
function renderB(c) {
  const out = [];
  out.push(scoreHeadHtml(c));
  out.push(dimSectionHtml(c));
  out.push(bindingSectionHtml(c));
  out.push(catalogSectionHtml(c));
  return out.join('');
}

function scoreHeadHtml(c) {
  const out = [];
  out.push('<section class="sec no-rule">');
  if (!c.compat) {
    out.push('<div class="score-head"><div class="score-main"><span class="score-num">—</span><span class="score-label">无 compat 快照</span></div>' +
      '<div class="score-threshold">按 E-06：不显示 0，不使用 split 均值顶替。</div>' +
      '<div class="score-context">该 case 的 compat 数据未装载；绑定映射与证据缺口仍按实际数据展示。</div></div>');
    out.push('<p class="src">数据来源：p11-lite-data.json#cases[].compat（缺失）</p>');
    out.push('</section>');
    return out.join('');
  }
  const sc = c.compat.splitContext || {};
  const weak = (c.compat.weakDimensions || []);
  out.push('<div class="score-head">');
  out.push('<div class="score-main"><span class="score-num num">' + fmt(c.compat.value, 3) + '</span>' +
    '<span class="score-label">本 draft compat · 静态近似</span>' + tipBtn('case.compat', '本 draft compat 口径与来源') + '</div>');
  out.push('<div class="score-threshold">冻结目标 <b>≥ ' + fmt(c.compat.threshold || 0.8, 2) + '</b>（近似口径） · <span class="muted">≠ 执行 / 语义等价</span> ' + tipBtn('case.threshold', '阈值口径') + '</div>');
  out.push('<div class="score-context">公开聚合 ' + fmt(sc.publicMean, 3) + '（30 drafts）· dev 聚合 ' + fmt(sc.devMean, 3) + '（45 drafts）· sealed held-out 0.895 只在顶部四联，不在本块重复。</div>');
  if (weak.length) {
    const weakText = weak.map(function (w) {
      return (DIMS.find(function (d) { return d.key === w.dimension; }) || {}).zh || w.dimension;
    }).join(' / ');
    out.push('<div class="score-warn"><span aria-hidden="true">≈</span><span>弱维（冻结 mean &lt; 0.8）：' + esc(weakText) + '；presentation / configInvariants 的 0.65 口径见维表 ⓘ。</span></div>');
  }
  out.push('<div class="score-context" style="margin-top:5px">' + esc(c.compat.sourcePath || 'p10-compat/out/compat.json') + ' · 本 case 分 ≠ split 聚合 ≠ held-out 0.895</div>');
  out.push('</div>');
  out.push('</section>');
  return out.join('');
}

function dimSectionHtml(c) {
  const out = [];
  const weights = weightsFor(c).weights;
  const dims = (c.compat && c.compat.dimensions) || null;
  out.push('<section class="sec" id="b-dims">');
  out.push('<div class="sec-head"><div class="sec-title">九维 compat 表 <span class="count">冻结权重顺序</span></div>' +
    '<span class="sec-note">' + (state.gapOnly ? '只看缺口：仅 mean &lt; 1 或缺失的维度' : '点击维度展开公式与口径') + '</span></div>');
  if (!dims) {
    out.push('<p class="note">无 compat 快照：不显示九维分数，也不补 0；绑定映射照常显示（若有）。</p>');
    out.push('</section>');
    return out.join('');
  }
  const rows = DIMS.map(function (def) { return dimRowHtml(c, def, weights, dims); });
  const weakCount = DIMS.filter(function (def) {
    const d = dims[def.key];
    return !d || !isNum(d.mean) || d.mean < 1 || (def.required && (!d.atoms || d.atoms === 0));
  }).length;
  out.push('<div class="dim-table">');
  if (state.gapOnly) {
    const weakRows = rows.filter(function (r) { return r.weak; });
    if (!weakRows.length) {
      out.push('<p class="note">本 case 九维全部 exact（或 required 齐全）；gap-only 下无弱维可显示。</p>');
    } else {
      weakRows.forEach(function (r) { out.push(r.html); });
      out.push('<div class="fold-exact"><span class="dot exact"></span>其余 ' + (9 - weakRows.length) + ' 维 exact（已折叠，gap-only）</div>');
    }
  } else {
    rows.forEach(function (r) { out.push(r.html); });
  }
  out.push('</div>');
  out.push('<p class="src" style="margin-top:6px">公式：draft compat = Σ weight × mean(atoms)；vacuous 维剔除后重归一；required 缺失 = 0。权重来源 metricDefinitions.compat.dimensionWeights（冻结）。</p>');
  out.push('</section>');
  return out.join('');
}

function dimRowHtml(c, def, weights, dims) {
  const d = dims[def.key];
  const w = isNum(weights[def.key]) ? weights[def.key] : null;
  const required = !!def.required;
  const missing = !d || !isNum(d.mean);
  const atoms = d ? d.atoms : null;
  const mean = d ? d.mean : null;
  const requiredMissing = required && (!d || !atoms || atoms === 0);
  const vacuous = !required && d && atoms === 0;
  const weak = missing || !isNum(mean) || mean < 1 || requiredMissing;
  const open = state.openDims.has(def.key);
  const cls = ['dim-row'];
  if (isNum(mean) && mean < 0.8) cls.push('is-weak');
  if (requiredMissing) cls.push('is-zero');
  const out = [];
  out.push('<div class="' + cls.join(' ') + '" id="b-dim-' + esc(def.key) + '">');
  out.push('<button class="dim-row-main" type="button" data-action="toggle-dim" data-dim="' + esc(def.key) + '" aria-expanded="' + String(open) + '">');
  out.push('<span class="dim-name">' + esc(def.key) + '<span class="zh">' + esc(def.zh) + '</span>' +
    (w !== null ? '<span class="dim-weight">w ' + fmt(w, 2) + '</span>' : '') +
    (required ? '<span class="dim-req">required</span>' : '') + '</span>');
  out.push('<span class="dim-bar-wrap"><span class="dim-bar"><span style="width:' + (missing ? 0 : pctWidth(mean)) + '%"></span></span>' +
    '<span class="dim-mean">' + (missing ? '—' : fmt(mean, 3)) + '</span></span>');
  let side = '';
  if (missing) {
    side = '<span class="dim-atoms">数据未提供</span>' + (required ? '<span class="chip blocker">required 缺失 = 0</span>' : '');
  } else if (requiredMissing) {
    side = '<span class="dim-atoms">atoms ' + fmtInt(atoms) + '</span><span class="chip blocker">required 缺失 = 0</span>';
  } else if (vacuous) {
    side = '<span class="chip neutral">空（剔除）</span><span class="dim-atoms">重归一</span>';
  } else {
    side = '<span class="dim-atoms">atoms ' + fmtInt(atoms) + '</span>' + (mean < 0.8 ? '<span class="chip approx">weak</span>' : '<span class="dot exact" aria-hidden="true"></span>');
  }
  out.push('<span class="dim-side">' + side + '</span>');
  out.push('</button>');
  if (open) {
    out.push('<div class="dim-detail">' + dimDetailHtml(c, def, d, w) + '</div>');
  }
  out.push('</div>');
  return { html: out.join(''), weak: weak };
}

function dimDetailHtml(c, def, d, w) {
  const out = [];
  const dims = (c.compat && c.compat.dimensions) || {};
  if (!d) {
    out.push('<div class="dim-formula">该维在冻结 compat.json 中不存在 = vacuous 剔除（不是 0 分）。required 维缺失时按 0 处理并标 blocker。</div>');
    return out.join('');
  }
  const contribution = isNum(w) && isNum(d.mean) ? w * d.mean : null;
  out.push('<div class="dim-formula">公式：weight × mean(atoms) = ' + fmt(w, 2) + ' × ' + fmt(d.mean, 3) + ' = <b>' + fmt(contribution, 3) + '</b> · atoms ' + fmtInt(d.atoms) + ' · ' + (def.required ? 'required' : 'optional') + '</div>');
  if (def.key === 'presentation') {
    if (d.atoms > 0 && d.mean === 0) {
      const pres = presentationRefs(c);
      out.push('<div class="note warn dim-note">计分口径注意（task-90 caveat C-1）：P10 compat-eval 对 presentation 使用类别名而非 kindMatch，导致 atoms&gt;0 但 mean=0；<b>0 不代表未绑定 / 未建模</b>。该 case ' + pres.length + ' 个 presentation ref 均在 catalog（kindMatch 见绑定映射）。' + tipBtn('dim.presentation', 'presentation 计分口径') + '</div>');
    } else {
      out.push('<div class="note warn dim-note">presentation 0.65 为 profile fallback / metric partial 口径；不是真实菜单 / 报表执行结果。' + tipBtn('dim.presentation', 'presentation 计分口径') + '</div>');
    }
  }
  if (def.key === 'configInvariants') {
    out.push('<div class="note warn dim-note">计分口径注意（task-90 caveat C-2）：catalog.profileConfigAxes 全为空 → 所有 configCondition 固定 partial=0.65，<b>不代表轴命中</b>。' + tipBtn('dim.configInvariants', 'configInvariants 计分口径') + '</div>');
  }
  out.push('<div class="dim-legend">atom 计分：exact 1.0 / alias 0.9 / parent-child 0.8 / partial 0.65 / missing 0。atom 明细未装载时，以维度分与绑定映射为准。</div>');
  out.push('<div class="src" style="margin-top:3px">来源：' + esc(c.compat && c.compat.sourcePath || 'p10-compat/out/compat.json') + '</div>');
  return out.join('');
}

function bindingSectionHtml(c) {
  const binding = c.binding || {};
  const contract = binding.contract || {};
  const refs = c.catalogRefs || {};
  const out = [];
  out.push('<section class="sec" id="b-bind">');
  out.push('<div class="sec-head"><div class="sec-title">绑定映射 <span class="count">draft → Odoo</span></div><span class="sec-note">kind 来自冻结 catalog</span></div>');
  if (binding.policy === 'not-applicable') {
    out.push('<p class="note warn">bindingPolicy = <b>not-applicable</b>：profile 不在 pinned-manifest 必需绑定范围；按 fail-closed 省略绑定，<b>不伪造</b>。not-applicable ≠ 不支持。</p>');
  }

  out.push('<div class="bind-group" id="b-bind-entity">');
  out.push('<div class="bind-subtitle"><span>实体 → Odoo model</span><span>' + fmtInt((binding.entityModels || []).length) + '</span></div>');
  out.push(entityBindRows(c, binding, refs));
  out.push('</div>');

  out.push('<div class="bind-group" id="b-bind-role">');
  out.push('<div class="bind-subtitle"><span>角色 → Odoo groups / recordRules</span><span>' + fmtInt((binding.roleGroups || []).length) + ' roles</span></div>');
  out.push(roleBindRows(c, binding, refs));
  out.push('</div>');

  out.push('<div class="bind-group" id="b-bind-presentation">');
  out.push('<div class="bind-subtitle"><span>Presentation → xmlid</span><span>' + presentationRefs(c).length + ' refs</span></div>');
  out.push(presentationBindRows(c, binding, refs));
  out.push('</div>');

  out.push('<div class="bind-group" id="b-bind-action">');
  out.push('<div class="bind-subtitle"><span>动作 → Odoo 机制</span><span>' + fmtInt((refs.actions || []).length) + '</span></div>');
  out.push(actionBindRows(c, refs));
  out.push('</div>');

  out.push(aclFactsFold(c, refs));
  out.push(failClosedBlocks(binding));
  out.push(normalizationLine(binding));
  out.push(unknownRefsBlock(binding));
  out.push(manifestLine(c, binding));

  out.push('</section>');
  return out.join('');
}

function entityBindRows(c, binding, refs) {
  const rows = binding.entityModels || [];
  const out = [];
  if (!rows.length) {
    const required = binding.contract && binding.contract.required && binding.contract.required.entityOdooModel;
    out.push('<p class="note' + (required ? ' gap' : '') + '">' + (required ? '未绑定（missing）：契约 required entityOdooModel，但 actual=0。' : '未声明实体绑定（不伪造）。') + '</p>');
    return out.join('');
  }
  rows.forEach(function (row) {
    const ref = (refs.models || []).find(function (m) { return m.ref === row.odooModel; });
    const kind = ref ? ref.kind : 'unknown';
    if (state.gapOnly && kind === 'exact') return;
    out.push('<div class="bind-row">');
    out.push('<div class="bind-left"><div class="bind-name">' + esc(row.entityId) + '<span class="kind-label">entity</span></div><div class="bind-sub">draft 实体</div></div>');
    out.push('<div class="bind-target"><span class="bind-arrow">→</span> <span class="mono">' + esc(row.odooModel) + '</span><div class="bind-sub">' + esc(ref && ref.source || '未命中 catalog') + (ref && ref.pinnedManifest ? ' · pinned' : '') + '</div></div>');
    out.push('<div class="bind-side">' + kindChip(kind) + '<span class="bind-src">' + esc(ref && ref.via || 'binding.entityModels') + '</span></div>');
    out.push('</div>');
  });
  if (state.gapOnly) out.push('<div class="gap-fold"><span class="dot exact"></span>exact 实体行已折叠（gap-only）</div>');
  return out.join('');
}

function roleBindRows(c, binding, refs) {
  const rows = binding.roleGroups || [];
  const rules = binding.recordRules || [];
  const out = [];
  if (!rows.length) {
    out.push('<p class="note' + (binding.contract && binding.contract.required && binding.contract.required.roleGroups ? ' gap' : '') + '">未绑定角色组（不伪造映射）' + (binding.skipped && binding.skipped.length ? '；见下方 fail-closed 项。' : '。') + '</p>');
  } else {
    rows.forEach(function (row) {
      const groupRefs = (refs.groups || []).filter(function (g) { return row.odooGroups.indexOf(g.ref) >= 0; });
      const kinds = groupRefs.map(function (g) { return g.kind; });
      const kind = kinds.length ? kinds.reduce(function (acc, k) { return acc === 'exact' ? k : acc === k ? acc : 'partial'; }, kinds[0]) : 'unknown';
      if (state.gapOnly && kind === 'exact') return;
      out.push('<div class="bind-row">');
      out.push('<div class="bind-left"><div class="bind-name">' + esc(row.roleId) + '<span class="kind-label">role · ' + esc(row.userType || 'unknown') + '</span></div><div class="bind-sub">draft 角色</div></div>');
      out.push('<div class="bind-target"><span class="bind-arrow">→</span> ' + (row.odooGroups || []).map(function (g) { return '<span class="mono">' + esc(g) + '</span>'; }).join('<br>') + '</div>');
      out.push('<div class="bind-side">' + kindChip(kind) + '<span class="bind-src">roleGroupFacts</span></div>');
      out.push('</div>');
    });
    if (state.gapOnly) out.push('<div class="gap-fold"><span class="dot exact"></span>exact 角色行已折叠（gap-only）</div>');
  }
  if (rules.length) {
    if (state.gapOnly) {
      out.push('<div class="gap-fold"><span class="dot approx"></span>' + rules.length + ' 条 recordRules 已折叠（gap-only；fail-closed 项仍显示）</div>');
    } else {
      out.push('<div class="bind-subtitle" style="padding-top:12px"><span>recordRules（V2 投影）</span><span>' + rules.length + '</span></div>');
      rules.forEach(function (r) {
        const scope = r.scope || {};
        out.push('<div class="recordrule"><span class="mono">' + esc(r.roleId) + '</span><span class="muted">on</span><span class="mono">' + esc(r.entityId) + '</span>' +
          '<span>' + (r.operations || []).map(function (op) { return '<span class="rr-op">' + esc(op) + '</span>'; }).join(' ') + '</span>' +
          '<span class="chip neutral">scope ' + esc(scope.kind || '—') + (scope.fieldId ? ' · ' + esc(scope.fieldId) : '') + '</span></div>');
      });
      out.push('<p class="src">recordRules 是 V2 声明 / 投影，不是 V3 模拟器执行或 V4 真实 ACL 证据。</p>');
    }
  } else if (!state.gapOnly) {
    out.push('<p class="src">未派发 recordRules（不伪造）；required recordRules=' + esc(String(binding.contract && binding.contract.required && binding.contract.required.recordRules)) + '。</p>');
  }
  return out.join('');
}

function presentationBindRows(c, binding, refs) {
  const refsList = refs.presentation || [];
  const out = [];
  if (!refsList.length) {
    out.push('<p class="note">未声明 / 未绑定 presentation（评估侧按 profile 近似计入维度分，非真实菜单 / 报表）。</p>');
    return out.join('');
  }
  const groups = {};
  refsList.forEach(function (r) {
    if (state.gapOnly && r.kindMatch === 'exact') return;
    (groups[r.kind] = groups[r.kind] || []).push(r);
  });
  const keys = Object.keys(groups);
  if (!keys.length) {
    out.push('<div class="gap-fold"><span class="dot exact"></span>' + refsList.length + ' 个 presentation ref 全部 exact（已折叠，gap-only）</div>');
    return out.join('');
  }
  keys.forEach(function (kind) {
    out.push('<div class="bind-subtitle" style="padding-top:8px"><span>' + esc(kind) + '</span><span>' + groups[kind].length + '</span></div>');
    groups[kind].forEach(function (r) {
      out.push('<div class="bind-row">');
      out.push('<div class="bind-left"><div class="bind-name">' + esc(kind) + '<span class="kind-label">presentation</span></div><div class="bind-sub">' + esc(r.model || '无 model 事实') + '</div></div>');
      out.push('<div class="bind-target"><span class="bind-arrow">→</span> <span class="mono">' + esc(r.ref) + '</span></div>');
      out.push('<div class="bind-side">' + kindChip(r.kindMatch || 'unknown') + '<span class="bind-src">' + esc(r.source || 'catalog') + '</span></div>');
      out.push('</div>');
    });
  });
  return out.join('');
}

function actionBindRows(c, refs) {
  const rows = refs.actions || [];
  const out = [];
  if (!rows.length) return '<p class="note">无动作映射明细（不逐条伪造 action → Odoo 机制）。</p>';
  rows.forEach(function (r) {
    const kind = r.kind || 'unknown';
    if (state.gapOnly && kind === 'exact') return;
    out.push('<div class="bind-row">');
    out.push('<div class="bind-left"><div class="bind-name">' + esc(r.draftActionName || r.draftActionId) + '<span class="kind-label">' + esc(r.concept || '') + '</span></div><div class="bind-sub">' + esc(r.draftActionId || '') + '</div></div>');
    out.push('<div class="bind-target"><span class="bind-arrow">→</span> <span class="mono">' + esc(r.odooMechanism || '—') + '</span></div>');
    out.push('<div class="bind-side">' + kindChip(kind) + '<span class="bind-src">actionConcept</span></div>');
    out.push('</div>');
  });
  if (state.gapOnly) out.push('<div class="gap-fold"><span class="dot exact"></span>exact 动作行已折叠（gap-only）</div>');
  return out.join('');
}

function aclFactsFold(c, refs) {
  const rows = refs.aclFacts || [];
  const out = [];
  out.push('<details class="fold"><summary><span class="caret">▶</span>ACL 事实（catalog 引用） <span class="fold-label">' + rows.length + ' 条 · 只读</span></summary>');
  out.push('<div class="fold-body">');
  if (!rows.length) {
    out.push('<p class="note">该 case 无 catalog ACL 引用（fail-closed，不猜域）。</p>');
  } else {
    out.push('<table class="evidence-table"><thead><tr><th>model / 组</th><th>op</th><th>scope / domain</th><th>kind</th></tr></thead><tbody>');
    rows.forEach(function (r) {
      out.push('<tr><td><span class="mono">' + esc(r.model || '—') + '</span><br><span class="src">' + esc(r.group === false ? '无组（全局）' : (r.group || '—')) + '</span></td>' +
        '<td><span class="mono">' + esc(r.operation || '—') + '</span></td>' +
        '<td>' + esc(r.scope || '—') + (r.domain ? '<br><span class="src mono">' + esc(firstSentence(r.domain, 120)) + '</span>' : '') + '</td>' +
        '<td>' + kindChip(r.kind || 'unknown') + '</td></tr>');
    });
    out.push('</tbody></table>');
  }
  out.push('<p class="src" style="margin-top:6px">这些是 live Odoo ACL 事实的 catalog 快照（P5-V4/pinned），不是本 draft 的 V4 执行结果。</p>');
  out.push('</div></details>');
  return out.join('');
}

function failClosedBlocks(binding) {
  const out = [];
  const skipped = binding.skipped || [];
  const unavailable = binding.unavailableOperations || [];
  if (!skipped.length && !unavailable.length) {
    return '<p class="src">fail-closed 省略 / 不可用操作：0 条。</p>';
  }
  out.push('<div class="bind-subtitle" style="padding-top:12px"><span>fail-closed 省略与不可用操作</span><span>' + (skipped.length + unavailable.length) + '</span></div>');
  skipped.forEach(function (s) {
    out.push('<div class="failclosed"><div class="fc-line">绑定省略：<b>' + esc(s.kind || '—') + '</b>（stage ' + esc(s.stage || '—') + '）</div>' +
      '<div class="fc-reason">' + esc(s.reason || '原因未装载') + '</div>' +
      '<div class="fc-meta">' + esc(s.roleId || '无 role') + ' · ' + esc(s.entityId || '无 entity') + ' · 不得写成“支持”</div></div>');
  });
  unavailable.forEach(function (u) {
    out.push('<div class="failclosed"><div class="fc-line">操作不可用：<b>' + esc(u.operation || '—') + '</b> · ' + esc(u.roleId || '无 role') + ' → ' + esc(u.catalogRoleId || '未映射') + '</div>' +
      '<div class="fc-reason">' + esc(u.reason || '原因未装载') + '</div>' +
      '<div class="fc-meta">' + esc(u.entityId || '—') + ' · scope ' + esc(u.scopeKind || '—') + ' · 不伪造能力</div></div>');
  });
  out.push('<p class="src">fail-closed 项始终显示，gap-only 不隐藏。</p>');
  return out.join('');
}

function normalizationLine(binding) {
  const n = binding.normalization;
  if (!n) return '';
  const renamed = n.renamed || [];
  const changed = n.bindingChanged || n.roleCanonChanged || n.aclChanged || renamed.length;
  if (!changed) return '<p class="src">未发生角色规范化 / 绑定注入。</p>';
  const renameText = renamed.map(function (r) { return r.from + ' → ' + r.to; }).join(' · ');
  return '<p class="norm-line"><span class="chip approx">已规范化</span>' + (renameText ? '<span class="mono">' + esc(renameText) + '</span>' : '') +
    '<span>binding ' + String(!!n.bindingChanged) + ' · roleCanon ' + String(!!n.roleCanonChanged) + ' · acl ' + String(!!n.aclChanged) + '</span>' +
    '<span class="muted-2">（规范化 ≠ 用户原话；由绑定层注入 / 重命名）</span></p>';
}

function unknownRefsBlock(binding) {
  const refs = binding.unknownRefs || [];
  if (!refs.length) return '<p class="src">未命中引用 0 条。</p>';
  const text = refs.map(function (r) { return typeof r === 'string' ? r : JSON.stringify(r); }).join(' · ');
  return '<div class="failclosed"><div class="fc-line">未命中引用 ' + refs.length + ' 条</div><div class="fc-reason mono">' + esc(text) + '</div><div class="fc-meta">按 missing 计，不猜测目标</div></div>';
}

function manifestLine(c, binding) {
  const cat = state.data && state.data.catalogSummary;
  const manifest = (cat && cat.manifest) || {};
  return '<p class="manifest-line">manifest ' + esc(shortHash(binding.manifestHash || manifest.manifestHash, 12)) + ' · Odoo ' + esc(binding.odooVersion || manifest.odooVersion || '—') + ' · db ' + esc(binding.database || manifest.database || '—') + '<br>来源 ' + esc(binding.sourcePath || 'p6-generation/results/*.json#finalize') + '</p>';
}

function catalogSectionHtml(c) {
  const cat = state.data && state.data.catalogSummary;
  const frozen = (state.data && state.data.referenceResults && state.data.referenceResults.p10Compat && state.data.referenceResults.p10Compat.frozen) || {};
  const counts = cat && cat.counts || {};
  const out = [];
  out.push('<section class="sec" id="b-catalog">');
  out.push('<div class="sec-head"><div class="sec-title">catalog 覆盖 <span class="count">受约束近似层</span></div>' +
    '<button class="btn small ghost" type="button" data-tip="catalog">查看条目 / 限制</button></div>');
  out.push('<div class="catalog-card">');
  out.push('<div class="catalog-counts"><span><b>' + fmtInt(counts.models) + '</b> models（6 pinned exact）</span><span>·</span><span><b>' + fmtInt(counts.actions) + '</b> actions</span><span>·</span>' +
    '<span><b>' + fmtInt(counts.groups) + '</b> groups</span><span>·</span><span><b>' + fmtInt(counts.aclFacts) + '</b> ACL facts</span><span>·</span>' +
    '<span><b>' + fmtInt(counts.presentation) + '</b> presentation</span><span>·</span><span><b>' + fmtInt(counts.appFamilies) + '</b> app families</span></div>');
  out.push('<div class="catalog-frozen"><span>catalog <span class="mono">' + esc(shortHash(frozen.catalogSha256, 8)) + '</span></span><span>metric <span class="mono">' + esc(shortHash(frozen.metricSha256, 8)) + '</span></span>' +
    '<span>binding <span class="mono">' + esc(shortHash(frozen.bindingSha256, 8)) + '</span></span><span>frozenAt ' + esc(frozen.frozenAt || '—') + '</span></div>');
  out.push('<p class="src" style="margin-top:7px">catalog 是受约束近似层，不是官方产品；未收录模型 / 动作按 missing 计。本页不提供编辑或执行。</p>');
  out.push('</div></section>');
  return out.join('');
}

/* ---------------------------------------------------------------- Block C */
function renderC(c) {
  const out = [];
  out.push(verdictHtml(c));
  out.push(ladderHtml(c));
  out.push(m8CardHtml(c));
  out.push(contractHardGateHtml(c));
  out.push(caseGapsHtml(c));
  out.push(fixedDisclosuresHtml());
  out.push(caveatsHtml());
  out.push(historyGapsFold());
  out.push(evidenceFold(c));
  out.push(v4RefFold(c));
  out.push('<p class="src">C 块口径：本 case 数据来自 p11-lite-data.json；G1–G5 与 caveats 来自已公开 P10/P9 报告，是固定披露，不受 gap-only 影响。</p>');
  return out.join('');
}

function verdictHtml(c) {
  const v = c.verification || {};
  const levels = v.levels || {};
  const out = [];
  out.push('<section class="sec no-rule">');
  out.push('<div class="verdict">');
  out.push('<div class="verdict-line"><span class="v-status">' + chipFor(v.status || '未装载', v.status === 'validated' ? 'accent' : 'unknown') + '</span>' +
    '<span class="chip notexec"><span class="lock-icon" aria-hidden="true">🔒</span>verified = 0</span>' +
    '<span class="chip notexec">V3 ' + esc(levels.V3 || 'NOT EXECUTED') + '</span>' +
    '<span class="chip notexec">V4 ' + esc(levels.V4 || 'NOT EXECUTED') + '</span>' + tipBtn('verification', '验证阶梯口径') + '</div>');
  out.push('<p class="verdict-explain">验证五态中当前最多到 <b>validated</b>；verified 需要经 adapter 校验的 V3/V4 <b>executionEvidence</b>，当前没有，所以是 <b>0</b>，不是“通过”。</p>');
  out.push('</div>');
  const evidenceGaps = (c.gaps || []).filter(function (g) { return g.kind === 'verification.not-executed'; });
  if (evidenceGaps.length) {
    out.push('<p class="note">固定证据缺口：' + evidenceGaps.map(function (g) { return (g.missingLevels || []).join(' / ') || 'V3/V4'; }).join(' · ') + ' 未执行；不计入 case 缺口计数（避免每个 case 恒为 1）。</p>');
  }
  out.push('</section>');
  return out.join('');
}

function ladderHtml(c) {
  const v = c.verification || {};
  const levels = v.levels || {};
  const defs = [
    { level: 'V0', name: 'schema', desc: 'draft 结构校验' },
    { level: 'V1', name: 'compile / gate', desc: '编译 + 空间校验' },
    { level: 'V2', name: 'projection', desc: '绑定投影（pinned manifest refs + 契约）' },
    { level: 'V3', name: '模拟器执行', desc: 'AISEP 确定性模拟器：未执行 / 无证据' },
    { level: 'V4', name: '真实 Odoo', desc: '登录 / ACL / 菜单 / 报表：未执行 / 无证据' }
  ];
  const passDefs = [];
  const execDefs = [];
  defs.forEach(function (d) {
    const status = levels[d.level] || 'NOT EXECUTED';
    if (status === 'PASS' && state.gapOnly) passDefs.push({ d: d, status: status });
    else execDefs.push({ d: d, status: status });
  });
  const out = [];
  out.push('<section class="sec">');
  out.push('<div class="sec-head"><div class="sec-title">验证阶梯 V0–V4</div><span class="sec-note">verified 永远置灰：需要 executionEvidence</span></div>');
  if (state.gapOnly && passDefs.length) {
    out.push('<details class="fold"><summary><span class="caret">▶</span>' + passDefs.length + ' 个 PASS 层级已折叠（gap-only；V3/V4 NOT EXECUTED 仍显示）</summary><div class="fold-body"><div class="ladder">');
    passDefs.forEach(function (x) { out.push(ladderRowHtml(x.d, x.status)); });
    out.push('</div></div></details>');
  }
  out.push('<div class="ladder">');
  execDefs.forEach(function (x) { out.push(ladderRowHtml(x.d, x.status)); });
  out.push('<div class="ladder-row is-disabled"><span class="ladder-level">verified</span><span class="ladder-mean">需要 V3/V4 executionEvidence<span class="sub">当前 executionEvidence 0；verified = 0（disabled，不可伪造）</span></span><span class="chip notexec"><span class="lock-icon" aria-hidden="true">🔒</span>0</span></div>');
  out.push('</div>');
  out.push('<p class="src" style="margin-top:6px">五态：rejected / incomplete / unverified / validated / verified；V2 PASS 是投影，不等于执行。</p>');
  out.push('</section>');
  return out.join('');
}

function ladderRowHtml(d, status) {
  const disabled = status !== 'PASS';
  return '<div class="ladder-row' + (disabled ? ' is-disabled' : '') + '"><span class="ladder-level">' + esc(d.level) + '</span>' +
    '<span class="ladder-mean">' + esc(d.name) + '<span class="sub">' + esc(d.desc) + '</span></span>' + statusChip(status) + '</div>';
}

function m8CardHtml(c) {
  const m8 = c.exactM8;
  const out = [];
  out.push('<section class="sec">');
  out.push('<div class="sec-head"><div class="sec-title">exact M8 <span class="count">跨说法语义一致</span></div>' + (m8 ? tipBtn('m8.case', '本 case M8 口径') : '') + '</div>');
  if (!m8) {
    out.push('<p class="note">未装载 exact M8 数据；不默认 0，也不引用 held-out 0.406。</p>');
  } else if (!m8.eligible) {
    out.push('<p class="note">exact M8：<b>N/A（单说法，无多说法 pair）</b> · eligible=false / 分母 0。' + tipBtn('m8.case', 'public M8 口径') + '</p>');
    out.push('<p class="src">不得把 held-out 0.406 当作本 case M8；public exact M8 不可计算与 P10 报告同口径。</p>');
  } else {
    out.push('<div class="meta-line"><span class="score-label">本 case M8</span><b class="num">' + fmt(m8.score, 4) + '</b>' + chipFor(m8.status || '—', m8.status === 'equivalent' ? 'exact' : 'approximate') +
      '<span class="muted">聚合 dev 13/15 = ' + fmt(m8.aggregate && m8.aggregate.m8, 3) + '（与 held-out 0.406 非同一层）</span>' + tipBtn('m8.case', 'dev case M8 口径') + '</div>');
    if (m8.mismatchedDimensions && m8.mismatchedDimensions.length) {
      out.push('<p class="note warn" style="margin-top:7px">mismatchedDimensions：' + esc(m8.mismatchedDimensions.join(' / ')) + '；这是语义一致失败，不是 compat 分数。</p>');
    }
    out.push('<p class="src" style="margin-top:6px">来源：' + esc(m8.sourcePath || 'p9-dev/out/p9-dev.json') + ' · 度量未改。</p>');
  }
  out.push('</section>');
  return out.join('');
}

function contractHardGateHtml(c) {
  const contract = (c.binding && c.binding.contract) || (c.verification && c.verification.contract);
  const hg = c.evaluationDraft && c.evaluationDraft.validation && c.evaluationDraft.validation.hardGate;
  const ev = c.verification && c.verification.executionEvidence;
  const unknown = (c.binding && c.binding.unknownRefs || []).length;
  const unavailableDelete = (c.binding && c.binding.unavailableOperations || []).filter(function (u) { return u.operation === 'delete'; });
  const out = [];
  out.push('<section class="sec">');
  out.push('<div class="sec-head"><div class="sec-title">契约与硬门 <span class="count">本 case</span></div>' + tipBtn('contract', '契约口径') + '</div>');
  const passed = [];
  if (contract && contract.ok && !contract.skipped) passed.push('contract ok');
  if (hg && hg.ok) passed.push('hardGate ok');
  if (state.gapOnly && passed.length) {
    out.push('<details class="fold"><summary><span class="caret">▶</span>通过项 ' + passed.length + ' 已折叠（gap-only）：' + esc(passed.join(' · ')) + '</summary><div class="fold-body">' + contractTableHtml(contract) + hardGridHtml(c, hg, ev, unknown, unavailableDelete) + '</div></details>');
  } else {
    out.push(contractTableHtml(contract));
    out.push(hardGridHtml(c, hg, ev, unknown, unavailableDelete));
  }
  out.push('<p class="src" style="margin-top:6px">契约只校验绑定投影形状；硬门不等于 V3/V4 执行。M13=0 / 183 refs / 96/96 clean 等为 held-out 聚合，列在下方证据链。</p>');
  out.push('</section>');
  return out.join('');
}

function contractTableHtml(contract) {
  if (!contract) return '<p class="note">契约数据未装载（不默认 ok）。</p>';
  const req = contract.required || {};
  const act = contract.actual || {};
  const rows = [
    ['entityOdooModel', '实体 model', 'entityOdooModel'],
    ['roleGroups', '角色组', 'roleGroups'],
    ['presentation', '演示 refs', 'presentation'],
    ['recordRules', '记录规则', 'recordRules']
  ];
  const out = [];
  out.push('<div class="contract-table">');
  rows.forEach(function (r) {
    out.push('<div class="contract-row"><span class="cr-name">' + esc(r[1]) + ' <span class="mono muted-2">' + esc(r[0]) + '</span></span>' +
      '<span class="cr-req">' + (req[r[0]] ? '<span class="chip blocker">required</span>' : '<span class="chip neutral">optional</span>') + '</span>' +
      '<span class="mono">actual ' + fmtInt(act[r[0]]) + '</span></div>');
  });
  out.push('</div>');
  out.push('<div class="meta-line" style="margin-top:7px">' + (contract.ok ? chipFor('contract ok', 'exact') : contract.skipped ? chipFor('skipped', 'approx') : chipFor('未通过', 'blocker')) +
    '<span>bindingPolicy ' + esc((contract.bindingPolicy || '—')) + '</span>' + tipBtn('contract', '契约口径') + '</div>');
  return out.join('');
}

function hardGridHtml(c, hg, ev, unknown, unavailableDelete) {
  const checked = hg && hg.checked ? hg.checked : null;
  const out = [];
  out.push('<div class="hardgrid">');
  out.push('<div class="hardcell"><b>' + (hg ? (hg.ok ? 'ok' : '未通过') : '未装载') + '</b>hardGate · violations ' + fmtInt(hg && hg.total) + (checked ? ' · checked ' + esc(JSON.stringify(checked)) : '') + '</div>');
  out.push('<div class="hardcell"><b>' + fmtInt(unknown) + '</b>未命中 / 伪造引用（本 case）</div>');
  out.push('<div class="hardcell"><b>' + (unavailableDelete.length ? 'fail-closed' : '无 delete 派生') + '</b>delete 推导 ' + (unavailableDelete.length ? '被拒绝，不伪造' : '（本 case 未声明）') + '</div>');
  out.push('<div class="hardcell"><b>0</b>verified 自报' + (ev ? ' · executionEvidence provided ' + fmtInt(ev.provided) : ' · executionEvidence 未装载') + '</div>');
  out.push('<div class="hardcell"><b>0</b>M13（held-out 聚合硬门）</div>');
  out.push('<div class="hardcell"><b>0</b>recordRules 非法（held-out 聚合：delete 0 / company 0）</div>');
  out.push('</div>');
  return out.join('');
}

function caseGapsHtml(c) {
  const gaps = sortedGaps(c);
  const out = [];
  out.push('<section class="sec" id="c-gaps">');
  out.push('<div class="sec-head"><div class="sec-title">本 case 缺口 <span class="count">' + gaps.length + ' 条</span></div><span class="sec-note">不含固定证据缺口</span></div>');
  if (!gaps.length) {
    out.push('<p class="note">本 case 在当前口径下<b>无 binding / contract / compat 缺口</b>。这不代表执行通过：V3/V4 仍未执行，固定披露见下方。</p>');
    out.push('</section>');
    return out.join('');
  }
  out.push('<div class="gap-list">');
  gaps.forEach(function (g, i) {
    out.push(gapItemHtml(g, i));
  });
  out.push('</div>');
  out.push('<p class="src" style="margin-top:6px">计数口径：cases[].gaps 去掉 verification.not-executed；固定披露 5 条单独计。</p>');
  out.push('</section>');
  return out.join('');
}

function gapMeta(g) {
  const meta = GAP_META[g.kind] || { label: g.kind || '未知缺口', construct: '未知', severity: 'minor' };
  return meta;
}

function gapTitle(g) {
  const meta = gapMeta(g);
  switch (g.kind) {
    case 'binding.skipped': return '绑定省略：' + (g.kind || g.bindingKind || meta.label) + '（fail-closed）';
    case 'binding.unavailable-operation': return '操作不可用：' + (g.roleId || '未知角色') + ' · ' + (g.operation || '操作');
    case 'binding.not-applicable': return '绑定 not-applicable（不伪造）';
    case 'compat.weak-dimension': return '兼容弱维：' + (g.dimension || '—') + '（mean ' + fmt(g.mean, 3) + '，w ' + fmt(g.weight, 2) + '）';
    case 'm8.mismatch': return 'M8 语义不一致：' + (g.dimension || '—');
    case 'plan.appDomain-approx': return 'appDomain 跨域近似（已知限制）';
    case 'requirement.open-hole': return '需求未决：' + (g.title || g.holeId || '未命名问题');
    default: return meta.label + '：' + (g.kind || '未知');
  }
}

function gapItemHtml(g, i) {
  const severity = gapSeverity(g);
  const meta = gapMeta(g);
  const open = state.openGaps.has(String(i));
  const details = g.detail || g.reason || '';
  const out = [];
  out.push('<div class="gap-item sev-' + esc(severity) + '">');
  out.push('<button class="gap-main" type="button" data-action="toggle-gap-item" data-gap-index="' + i + '" aria-expanded="' + String(open) + '">');
  out.push('<span class="gap-sev" aria-hidden="true"></span>');
  out.push('<span><span class="gap-title">' + esc(gapTitle(g)) + '<span class="chip ' + (severity === 'major' ? 'approx' : severity === 'blocker' ? 'blocker' : 'neutral') + '">' + esc(severity) + '</span>' +
    (g.kind === 'requirement.open-hole' ? '<span class="chip paper">需要产品决策</span>' : '') + '</span>' +
    '<span class="gap-evidence">' + esc(firstSentence(details, 150)) + '</span>' +
    '<span class="gap-meta"><span>' + esc(meta.construct) + '</span><span class="mono">' + esc(g.kind || 'unknown') + '</span>' +
    (g.roleId ? '<span class="mono">' + esc(g.roleId) + '</span>' : '') +
    (g.operation ? '<span>op ' + esc(g.operation) + '</span>' : '') +
    (g.dimension ? '<span>dim ' + esc(g.dimension) + '</span>' : '') +
    (g.source ? '<span class="mono">' + esc(srcShort(g.source)) + '</span>' : '') + '</span></span>');
  out.push('</button>');
  if (open) {
    out.push('<div class="gap-detail-box">');
    out.push('<div class="gap-evidence">' + esc(details) + '</div>');
    if (g.variantConfigConditions) out.push('<p class="src">variantConfigConditions 差异：' + esc(firstSentence(JSON.stringify(g.variantConfigConditions), 320)) + '</p>');
    if (g.source) out.push('<p class="src">来源：<span class="mono">' + esc(g.source) + '</span></p>');
    if (g.dimension) out.push('<div style="margin-top:6px"><button class="btn small" type="button" data-action="scroll-dim" data-dim="' + esc(g.dimension) + '">定位 B 块维度</button></div>');
    out.push('</div>');
  }
  out.push('</div>');
  return out.join('');
}

function fixedDisclosuresHtml() {
  const out = [];
  out.push('<section class="sec" id="c-fixed">');
  out.push('<div class="fixed-label">全局固定披露 <span class="tag">固定披露 5</span> <span class="muted-2">不可筛选 / 不可折叠 / 始终显示</span></div>');
  G_CARDS.forEach(function (g) {
    out.push('<div class="fixed-card ' + (g.severity === 'gap' ? 'is-gap' : '') + '">');
    out.push('<div class="fc-head"><span class="fc-title">' + esc(g.title) + '</span>' + tipBtn(g.id.toLowerCase(), g.title + ' 口径') + '</div>');
    out.push('<div class="fc-body">' + esc(g.body) + '</div>');
    out.push('<div class="fc-not">这不是什么：' + esc(g.not) + '</div>');
    out.push('<div class="src" style="margin-top:2px">来源：' + esc(g.source) + '</div>');
    out.push('</div>');
  });
  out.push('<p class="src">这 5 条是页面常量（来自已公开 P10/P9 报告），不属于 case 数据，不随 case 切换或过滤消失。</p>');
  out.push('</section>');
  return out.join('');
}

function caveatsHtml() {
  const caveats = (state.data && state.data.caveats) || [];
  const limits = (state.data && state.data.knownLimitations) || [];
  const out = [];
  out.push('<section class="sec" id="c-caveats">');
  out.push('<div class="sec-head"><div class="sec-title">数据口径注意 <span class="count">' + caveats.length + ' 条 · 始终可见</span></div></div>');
  out.push('<div class="caveat-card">');
  caveats.forEach(function (cav) {
    out.push('<div class="caveat-row"><div><span class="caveat-id">' + esc(cav.id) + '</span> ' + tipBtn('caveat.' + cav.id, cav.id + ' 口径') + '</div>' +
      '<div class="caveat-obs">' + esc(firstSentence(cav.observation, 190)) + '</div>' +
      (cav.handling ? '<div class="caveat-handling">处理：' + esc(firstSentence(cav.handling, 140)) + '</div>' : '') + '</div>');
  });
  out.push('</div>');
  if (limits.length) {
    out.push('<details class="fold"><summary><span class="caret">▶</span>已知限制 <span class="fold-label">' + limits.length + ' 条 · 不因展示消失</span></summary><div class="fold-body">');
    limits.forEach(function (lim) {
      out.push('<div class="caveat-row"><div><span class="caveat-id">' + esc(lim.id) + '</span> ' + tipBtn('known.' + lim.id, lim.id + ' 已知限制') + '</div><div class="caveat-obs">' + esc(firstSentence(lim.detail, 200)) + '</div><div class="caveat-handling">来源：' + esc(srcShort(lim.source || '')) + '</div></div>');
    });
    out.push('</div></details>');
  }
  out.push('</section>');
  return out.join('');
}

function historyGapsFold() {
  const out = [];
  out.push('<section class="sec">');
  out.push('<details class="fold"><summary><span class="caret">▶</span>历史能力缺口 <span class="fold-label">历史 P5 归因 · 聚合 · 非本 case 判定</span></summary><div class="fold-body">');
  out.push('<table class="hist-table"><thead><tr><th>构造</th><th>计数</th></tr></thead><tbody>');
  HISTORY_GAPS.rows.forEach(function (r) {
    out.push('<tr><td>' + esc(r.construct) + ' <span class="src">' + esc(r.note) + '</span></td><td>' + r.count + '</td></tr>');
  });
  out.push('<tr><td>contract unverified <span class="src">roleGroups ' + HISTORY_GAPS.contractUnverified.roleGroups + ' / entity ' + HISTORY_GAPS.contractUnverified.entity + ' / recordRules ' + HISTORY_GAPS.contractUnverified.recordRules + '</span></td><td>' + HISTORY_GAPS.contractUnverified.total + '</td></tr>');
  out.push('</tbody></table>');
  out.push('<p class="src" style="margin-top:7px">来源：' + esc(HISTORY_GAPS.source) + '。不出现 case ID，不下钻，不作为本 case 缺口；修复包编号以源文档为准。</p>');
  out.push('</div></details></section>');
  return out.join('');
}

function evidenceFold(c) {
  const frozen = (state.data && state.data.referenceResults && state.data.referenceResults.p10Compat && state.data.referenceResults.p10Compat.frozen) || {};
  const checks = SNAPSHOT.freezeChecks || [];
  const okAll = checks.length && checks.every(function (x) { return x.ok; });
  const out = [];
  out.push('<section class="sec">');
  out.push('<details class="fold"><summary><span class="caret">▶</span>证据链 / 冻结 <span class="fold-label">' + (okAll ? 'sha 校验通过' : 'sha 校验不完整') + ' · 默认折叠</span></summary><div class="fold-body">');
  out.push('<table class="evidence-table"><thead><tr><th>检查</th><th>值 / 来源</th></tr></thead><tbody>');
  out.push('<tr><td>冻结先于评估</td><td>frozenAt <span class="mono">' + esc(frozen.frozenAt || '—') + '</span> &lt; 快照 <span class="mono">' + esc(SNAPSHOT.generatedAt || '—') + '</span>（P10 报告 §0）</td></tr>');
  out.push('<tr><td>catalog / metric / binding sha</td><td>' + checks.map(function (x) { return esc(x.label) + ' <span class="mono">' + esc(shortHash(x.actual, 8)) + '</span> ' + (x.ok ? '✓' : '✗'); }).join(' · ') + '</td></tr>');
  out.push('<tr><td>M8 度量 sha</td><td><span class="mono">75806ee23d59…</span>（P9 记录，未改；数据自检 m8-metric-sha PASS）</td></tr>');
  out.push('<tr><td>binding refs（held-out 聚合）</td><td>' + HELDOUT.hardGates.bindingRefs + ' refs / ' + HELDOUT.hardGates.missingRefs + ' missing；recordRules 合法：delete 0 / company 0 / 非法 0</td></tr>');
  out.push('<tr><td>verified 自报</td><td>' + HELDOUT.verified.count + '；hard gate ' + HELDOUT.hardGates.cleanDrafts + '/' + HELDOUT.hardGates.cleanDrafts + ' clean · ' + HELDOUT.hardGates.violations + ' violations（held-out 聚合）</td></tr>');
  out.push('<tr><td>manifest</td><td><span class="mono">' + esc(shortHash(state.data && state.data.catalogSummary && state.data.catalogSummary.manifest && state.data.catalogSummary.manifest.manifestHash, 12)) + '</span> · Odoo ' + esc(state.data && state.data.catalogSummary && state.data.catalogSummary.manifest && state.data.catalogSummary.manifest.odooVersion || '—') + ' · db ' + esc(state.data && state.data.catalogSummary && state.data.catalogSummary.manifest && state.data.catalogSummary.manifest.database || '—') + '</td></tr>');
  out.push('<tr><td>数据快照自检</td><td>' + (SNAPSHOT.validation ? (SNAPSHOT.validation.checksPassed || (SNAPSHOT.validation.checks || []).filter(function (x) { return x.ok; }).length) + '/' + (SNAPSHOT.validation.checksTotal || (SNAPSHOT.validation.checks || []).length) + ' PASS' : '未装载') + ' · ' + esc(SNAPSHOT.generatedAt || '时间未装载') + '</td></tr>');
  out.push('</tbody></table>');
  out.push('<p class="note warn" style="margin-top:8px">以上 held-out 硬门是<b>聚合</b>，不是本 case 的 V3/V4 执行证据；不升级任何 case 状态。' + tipBtn('freeze', '冻结与证据链口径') + '</p>');
  out.push('<p class="src">来源：' + HELDOUT.sources[0] + '；p10-compat/freeze.json；p11-lite-data.json#validation。</p>');
  out.push('</div></details></section>');
  return out.join('');
}

function v4RefFold(c) {
  const v4 = c.v4Evidence;
  const out = [];
  out.push('<section class="sec">');
  if (!v4) {
    out.push('<p class="src">无历史 V4 参考（本 case 未提供 v4Evidence）。</p>');
    out.push('</section>');
    return out.join('');
  }
  const ref = v4.reference || {};
  out.push('<details class="fold"><summary><span class="caret">▶</span>历史 V4 参考（不适用本 draft：draftHash 不同） <span class="fold-label">applicableToThisDraft=false</span></summary><div class="fold-body">');
  out.push('<div class="history-ref">');
  out.push('<p class="fc-body">' + esc(v4.reason || '') + '</p>');
  out.push('<dl class="kv" style="margin-top:7px">' +
    '<dt>参考 draft</dt><dd><span class="mono">' + esc(ref.draftHash || '—') + '</span></dd>' +
    '<dt>V3 / V4</dt><dd>' + statusChip(ref.verificationLevels && ref.verificationLevels.V3) + ' ' + statusChip(ref.verificationLevels && ref.verificationLevels.V4) + '</dd>' +
    '<dt>V4 artifact</dt><dd>' + esc(ref.v4Artifact && ref.v4Artifact.path || '—') + ' · ' + esc(ref.v4Artifact && ref.v4Artifact.verdict || '—') + ' · ' + fmtInt(ref.v4Artifact && ref.v4Artifact.passed) + '/' + fmtInt(ref.v4Artifact && ref.v4Artifact.expectedChecks) + '</dd>' +
    '<dt>隔离库</dt><dd>' + esc(ref.v4Artifact && ref.v4Artifact.isolatedDb || '—') + '</dd>' +
    '<dt>sample</dt><dd>' + esc(ref.sampleStatus || '—') + '</dd>' +
    '</dl>');
  out.push('<p class="note gap" style="margin-top:8px">applicableToThisDraft=false：该证据绑定 p5-dsl-h3 的另一份 draftHash，与本快照评分 draft 不同；<b>不得</b>声称本 draft verified，也不显示“V4 通过”的绿色徽章。</p>');
  out.push('</div>');
  out.push('</div></details></section>');
  return out.join('');
}
