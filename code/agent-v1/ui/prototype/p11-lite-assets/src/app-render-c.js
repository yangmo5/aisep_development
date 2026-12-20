
/* ============================================================
   P11-Lite render part C — case picker list, sources sheet,
   and aliases used by error-state shells.
   ============================================================ */

function renderFixedDisclosures() { return fixedDisclosuresHtml(); }
function renderCaveats() { return caveatsHtml(); }

/* ---------------------------------------------------------------- case picker */
function renderCaseList() {
  const list = $('#cpList');
  if (!list) return;
  const opts = visibleCaseOptions();
  const idxById = new Map();
  opts.forEach(function (c, i) { idxById.set(c.id, i); });
  state.listActive = Math.min(Math.max(0, state.listActive), Math.max(0, opts.length - 1));

  $$('#cpTabs [data-split-tab]').forEach(function (btn) {
    const tab = btn.getAttribute('data-split-tab');
    if (tab === 'heldout') {
      btn.setAttribute('aria-selected', 'false');
      btn.disabled = true;
      return;
    }
    btn.setAttribute('aria-selected', String(!state.search && tab === state.splitTab));
  });

  const cov = coverageText();
  const sub = $('#cpSub');
  if (sub) {
    sub.textContent = state.search
      ? '搜索“' + state.search + '” · ' + opts.length + ' 个匹配（Lite ' + (state.data ? state.data.cases.length : 0) + ' case）'
      : 'Lite ' + (state.data ? state.data.cases.length : 0) + ' case · 公开 ' + cov.pub + '/' + cov.pubTotal + ' · dev ' + cov.dev + '/' + cov.devTotal;
  }

  const out = [];
  if (!opts.length) {
    out.push('<div class="cp-empty">没有匹配的 case<br><b>Lite 6 case：公开 4/30 · dev 2/15</b><br>清空搜索框可恢复列表；held-out 不开放 case。</div>');
  } else {
    const groupOrder = [];
    const groups = new Map();
    opts.forEach(function (c) {
      const key = c.split + '|' + c.profileId;
      if (!groups.has(key)) {
        groups.set(key, { split: c.split, profileId: c.profileId, items: [] });
        groupOrder.push(key);
      }
      groups.get(key).items.push(c);
    });
    groupOrder.forEach(function (key) {
      const g = groups.get(key);
      const label = state.search
        ? g.profileId + ' · ' + splitText(g.split)
        : (g.profileId + (g.split === 'dev' ? ' · dev' : ''));
      out.push('<div class="cp-group-label">' + esc(label) + '<span class="tag">' + splitText(g.split) + '</span><span class="tag">' + g.items.length + ' case</span></div>');
      if (g.split === 'dev' && !state.search) {
        out.push('<div class="src" style="padding:0 10px 4px">2 case × 3 说法（formal / colloquial / checklist）；Lite 仅装载 v.formal 的 evaluationDraft。</div>');
      }
      g.items.forEach(function (c) {
        const i = idxById.get(c.id);
        const selected = c.id === state.caseId;
        const active = i === state.listActive;
        out.push('<button class="cp-option' + (active ? ' is-active' : '') + '" type="button" role="option" id="cp-opt-' + i + '" data-case-id="' + esc(c.id) + '" data-index="' + i + '" aria-selected="' + String(selected) + '">' +
          '<span class="dot ' + (selected ? 'exact' : 'notexec') + '" aria-hidden="true"></span>' +
          '<span class="opt-main"><span class="opt-id">' + esc(c.id) + '</span><span class="opt-title">' + esc(c.area) + ' · ' + esc(c.profileId) + '</span></span>' +
          (selected ? '<span class="opt-check" aria-label="当前 case">✓</span>' : '') +
          '</button>');
      });
    });
  }
  list.innerHTML = out.join('');
  if (opts.length) list.setAttribute('aria-activedescendant', 'cp-opt-' + state.listActive);
  else list.removeAttribute('aria-activedescendant');
}

/* ---------------------------------------------------------------- sources sheet */
function renderSourcesSheet() {
  const body = $('#sourcesBody');
  if (!body) return;
  const d = state.data;
  const out = [];
  const cov = coverageText();
  const freeze = SNAPSHOT.freezeChecks || [];
  const frozen = (d && d.referenceResults && d.referenceResults.p10Compat && d.referenceResults.p10Compat.frozen) || {};
  const validation = (d && d.validation) || null;
  const checks = validation && validation.checks || [];

  out.push('<div class="sheet-sec">');
  out.push('<h3>快照与覆盖</h3>');
  out.push('<p>schema <span class="mono">' + esc(d && d.schema || '—') + '</span> · generatedAt <span class="mono">' + esc(d && d.generatedAt || '—') + '</span> · Lite <b>' + (d ? (d.cases || []).length : 0) + ' case</b>（公开 ' + cov.pub + '/30 · dev ' + cov.dev + '/15）。</p>');
  out.push('<p>数据来源仅 public/dev 工件；boundaries.heldoutRead = <b>' + esc(d && d.boundaries && d.boundaries.heldoutRead ? 'true' : 'false') + '</b>。held-out 只做四项聚合披露，无 case 内容 / ID / 分布。</p>');
  out.push('<p class="src">本页为只读静态原型：不请求网络、不连接 Odoo、不提供安装 / 执行 / 验证按钮。</p>');
  out.push('</div>');

  out.push('<div class="sheet-sec">');
  out.push('<h3>四联口径（页面常量 · 不在 p11-lite-data.json 中）</h3>');
  out.push('<table class="evidence-table"><thead><tr><th>项</th><th>值 / 来源</th></tr></thead><tbody>');
  out.push('<tr><td>compat</td><td><b>0.895</b>（全文 0.895071）· 96 drafts / 32 cases · 阈值 0.80 · 低于阈值 0/96 · exploratory<br><span class="src">p10-heldout/report.md §0/§2；p10-heldout-review.md §0</span></td></tr>');
  out.push('<tr><td>exact M8</td><td><b>0.406</b>（全文 0.40625）· passed 13 / eligible 32 · different 19 · inconclusive 0 · macroSemanticConsistency 0.887763<br><span class="src">p9-heldout/m8-result.json；p10-heldout/report.md §3</span></td></tr>');
  out.push('<tr><td>V4</td><td><b>NOT EXECUTED</b> · external evidence provided=false；历史 366/366 隔离库 PASS 未回写 executionEvidence，不覆盖本工作台 case<br><span class="src">p10-heldout/report.md §4；p8-v4/public-evidence.json</span></td></tr>');
  out.push('<tr><td>verified</td><td><b>0</b> · 最多 validated；verified 需要 V3/V4 executionEvidence；不承认 self-claim<br><span class="src">p10-heldout 硬门；p10-heldout-review.md §1</span></td></tr>');
  out.push('</tbody></table>');
  out.push('<p class="note warn" style="margin-top:8px">compat 与 exact M8 非同一度量，禁止拼接；compat 不是安装 / 执行 / 语义等价证明。' + tipBtn('heldout.compat', 'compat 口径') + ' ' + tipBtn('heldout.m8', 'M8 口径') + '</p>');
  out.push('</div>');

  out.push('<div class="sheet-sec">');
  out.push('<h3>冻结先于评估 · sha 校验</h3>');
  out.push('<table class="evidence-table"><thead><tr><th>文件</th><th>sha256</th><th>结果</th></tr></thead><tbody>');
  freeze.forEach(function (f) {
    out.push('<tr><td>' + esc(f.label) + '</td><td class="mono src">' + esc(f.actual || 'missing') + '</td><td>' + (f.ok ? '<span class="chip exact">match</span>' : '<span class="chip blocker">mismatch</span>') + '</td></tr>');
  });
  out.push('</tbody></table>');
  out.push('<p class="src" style="margin-top:6px">frozenAt <span class="mono">' + esc(frozen.frozenAt || '—') + '</span>。冻结先于评估：P10 先 freeze（07:29:54Z）再评估；快照 generatedAt 晚于冻结。</p>');
  out.push('</div>');

  if (checks.length) {
    out.push('<div class="sheet-sec">');
    out.push('<h3>数据快照自检 ' + checks.filter(function (x) { return x.ok; }).length + '/' + checks.length + '</h3>');
    out.push('<table class="evidence-table"><thead><tr><th>检查</th><th>结果</th></tr></thead><tbody>');
    checks.forEach(function (c) {
      out.push('<tr><td>' + esc(c.name) + '<br><span class="src">' + esc(firstSentence(c.detail, 130)) + '</span></td><td>' + (c.ok ? '<span class="chip exact">PASS</span>' : '<span class="chip blocker">FAIL</span>') + '</td></tr>');
    });
    out.push('</tbody></table>');
    out.push('</div>');
  }

  out.push('<div class="sheet-sec">');
  out.push('<h3>边界与“不包含”</h3>');
  const claims = (d && d.boundaries && d.boundaries.claims) || [];
  if (claims.length) {
    out.push('<ul>' + claims.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>');
  }
  const notIncluded = (d && d.boundaries && d.boundaries.notIncluded) || [];
  out.push('<p class="src" style="margin-top:5px">未纳入：' + notIncluded.length + ' 类 held-out / sealed 工件路径（不枚举、不回显）；' + esc(d && d.selection && d.selection.excluded || '') + '</p>');
  out.push('</div>');

  out.push('<div class="sheet-sec">');
  out.push('<h3>数据口径注意（caveats）</h3>');
  const caveats = (d && d.caveats) || [];
  out.push('<ul>' + caveats.map(function (c) { return '<li><span class="mono">' + esc(c.id) + '</span> · ' + esc(firstSentence(c.observation, 130)) + '</li>'; }).join('') + '</ul>');
  out.push('</div>');

  out.push('<div class="sheet-sec">');
  out.push('<h3>来源清单（' + ((d && d.sources || []).length) + ' 项 · 只读）</h3>');
  (d && d.sources || []).forEach(function (s) {
    out.push('<div class="src-row"><div><div class="src-path">' + esc(s.path) + '</div><div class="src-role">' + esc(s.role || '') + '</div></div><div class="src-sha mono">' + esc(shortHash(s.sha256, 12)) + '</div></div>');
  });
  out.push('<div class="src-row"><div><div class="src-path">page constants（held-out 聚合）</div><div class="src-role">' + esc(HELDOUT.sources.join('；')) + '</div></div><div class="src-sha mono">report-pinned</div></div>');
  out.push('</div>');

  out.push('<div class="sheet-sec">');
  out.push('<h3>键盘与可访问性</h3>');
  out.push('<ul><li><span class="mono">[</span> / <span class="mono">]</span> 上一个 / 下一个 case（当前 split 内）</li><li><span class="mono">/</span> 打开 case 选择器 · <span class="mono">?</span> 打不开本面板？请点顶部“来源与口径”</li><li><span class="mono">Esc</span> 关闭浮层 / 抽屉；选择器支持 ↑ ↓ Home End Enter</li><li>所有数字旁 ⓘ 可打开口径；颜色始终配合文字，不单靠颜色传意</li></ul>');
  out.push('</div>');

  out.push('<div class="sheet-sec">');
  out.push('<h3>这不是什么</h3>');
  out.push('<ul><li>不是官方产品；catalog 是受约束近似层，未收录按 missing 计。</li><li>不是安装 / 执行 / ACL / 菜单 / 报表证明；V4 NOT EXECUTED。</li><li>不是 verified 工作台；verified = 0，页面无绿色通过徽章。</li><li>不是 held-out case 浏览器；仅公开/dev 6 case + 四项聚合披露。</li></ul>');
  out.push('</div>');

  body.innerHTML = out.join('');
}
