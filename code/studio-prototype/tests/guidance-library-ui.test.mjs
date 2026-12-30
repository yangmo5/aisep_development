import assert from 'node:assert/strict'
import { existsSync, mkdtempDisposableSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformSync } from 'esbuild'
import {
  searchPractices,
  searchTemplates,
  searchUiPatterns,
  summarizeGuidanceLayers,
  summarizeGuidanceMatrix,
} from '../src/kernel-library.mjs'

const hooks = registerHooks({
  load(url, ctx, next) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    if (!url.endsWith('.jsx')) return next(url, ctx)
    const source = transformSync(readFileSync(fileURLToPath(url), 'utf8'), {
      loader: 'jsx',
      format: 'esm',
    }).code
    return { format: 'module', source, shortCircuit: true }
  },
})
const { Catalog, GuidancePackPanel } = await import('../src/KernelLibrary.jsx')
hooks.deregister()

const zh = (cn) => cn
const en = (_, english) => english

function sampleKnowledgeFixture() {
  const catalog = {
    current: '2.2.0',
    editions: ['2.2.0', '2.1.0', '2.0.0', '1.1.0', '1.0.0'],
    entries: [
      {
        id: 'scoped-visibility',
        version: '2.2.0',
        hash: 'a'.repeat(64),
        title: ['作用域可见性', 'Scoped visibility'],
        scope: ['多角色隔离读写', 'Multi-role isolated reads'],
        guidance: ['按角色与归属条件过滤查询', 'Filter queries by role and ownership'],
        source: 'code/software_engineering_templates/practices/2.2.0.json',
      },
      {
        id: 'role-handoff',
        category: 'ui',
        revision: 'b'.repeat(64),
        title: ['角色交接', 'Role handoff'],
        scope: ['写入后交接给另一角色', 'Write hands off to another role'],
        source: 'code/docs/ui/generated-app.md',
      },
    ],
  }
  const templateCatalog = {
    edition: '2026-12-16',
    total: 59,
    byCategory: { A: 8, B: 15, C: 14, D: 12, E: 10 },
    entries: [
      {
        id: 'security_review',
        title: 'Security Review',
        category: 'D',
        categoryLabel: 'D. Quality / Security / DevOps Templates',
        layer: 'module-a',
        consumption: 'registered',
        scope: 'Independent blind reviews and authorization boundaries.',
        sections: ['Applies When', 'Decision rules', 'Boundary check'],
        extraClauses: [{ id: 'security_review.independent-reviews', slug: 'independent-reviews', heading: 'Independent reviews' }],
      },
      {
        id: 'inventory_management',
        title: 'Inventory Management',
        category: 'E',
        categoryLabel: 'E. Domain-Specific Enterprise Templates',
        layer: 'module-a',
        consumption: 'scoped',
        scope: 'Material reservations, stock ledger and lot lineage.',
        sections: ['Applies When', 'Decision rules', 'Boundary check'],
        extraClauses: [{ id: 'inventory_management.material-reservations', slug: 'material-reservations', heading: 'Material reservations' }],
      },
      {
        id: 'v_model',
        title: 'V-Model Verification Lifecycle',
        category: 'A',
        categoryLabel: 'A. Generic SE Lifecycle Templates',
        layer: 'module-bc',
        consumption: 'registered',
        scope: 'High-assurance verification paired with acceptance criteria.',
        sections: ['Applies When', 'Delivery evidence'],
        extraClauses: [],
      },
      {
        id: 'mobile_app',
        title: 'Mobile Application',
        category: 'B',
        categoryLabel: 'B. Project-Type Templates',
        layer: 'scope-review-only',
        consumption: 'registered',
        scope: 'Scope conflict check only.',
        sections: ['Applies When'],
        extraClauses: [],
      },
    ],
  }
  const uiPatternCatalog = {
    version: '1.0.0',
    patterns: [
      {
        id: 'role-workflow-review',
        version: '1.0.0',
        title: '多角色审核流工作台',
        titleEn: 'Role workflow review console',
        navigation: 'sidebar',
        themePreset: 'clean-saas',
        accent: 'indigo',
        density: 'comfortable',
        radius: 'medium',
        createPlacement: 'modal',
        rowActionPlacement: 'rowActions',
        appliesWhen: 'roles >= 2 && (enumFields >= 1 || hasReviewWorkflow) && entities <= 5',
        layoutGuidelines: ['创建表单置于弹窗', '单条状态流转动作置于行内操作区'],
      },
      {
        id: 'multi-subsystem-platform',
        version: '1.0.0',
        title: '多子系统业务平台',
        titleEn: 'Multi-subsystem business platform',
        navigation: 'sidebar',
        themePreset: 'compact-erp',
        accent: 'blue',
        density: 'compact',
        radius: 'medium',
        createPlacement: 'modal',
        rowActionPlacement: 'rowActions',
        appliesWhen: 'entities >= 6 || subsystems >= 2',
        layoutGuidelines: ['按子系统分组侧边导航'],
      },
    ],
  }
  const guidancePack = {
    schema: 'aisep-guidance-pack/1',
    round: 1,
    specNumber: 2,
    packHash: 'c'.repeat(64),
    assembledAt: '2026-12-29T10:30:00.000Z',
    sources: {
      templatesEdition: '2026-12-16',
      practicesEdition: '2.2.0',
      curatedEdition: 2,
      adaptationRound: 1,
    },
    layers: {
      L1: { totalTemplates: 59, totalPractices: 18, totalUiPractices: 4, totalUiPatterns: 5, totalSkills: 13 },
      L2: {
        matchedTemplates: [
          {
            id: 'security_review',
            title: 'Security Review',
            category: 'D',
            layer: 'module-a',
            score: 8,
            matchedBy: ['clause', 'text'],
            clauses: ['Independent reviews'],
            reason: 'Matched blind review isolation terms.',
          },
        ],
        excludedTemplates: [
          { id: 'mobile_app', reason: 'Desktop-only scope boundary.' },
        ],
        matchedPractices: [
          {
            id: 'scoped-visibility',
            version: '2.2.0',
            hash: 'a'.repeat(64),
            title: '作用域可见性',
            purpose: 'check',
            status: 'provided',
            reason: 'Blind reviewers cannot see peer scores before completion.',
          },
          {
            id: 'money-boundaries',
            version: '2.2.0',
            hash: 'd'.repeat(64),
            title: '金额精度',
            purpose: 'recommend',
            status: 'excluded',
            reason: 'No currency field declared.',
          },
        ],
        matchedUiPractices: [
          { id: 'role-handoff', title: '角色交接', revision: 'b'.repeat(64), reason: 'Inspector submits to arbitrator.' },
        ],
        matchedUiPattern: {
          id: 'role-workflow-review',
          title: '多角色审核流工作台',
          titleEn: 'Role workflow review console',
          navigation: 'sidebar',
          themePreset: 'clean-saas',
          reason: 'Multi-role review workflow with <= 5 entities.',
        },
      },
      L3: {
        round: 1,
        summary: { covered: 5, missing: 1, conflict: 0 },
        localRules: [
          {
            id: 'prac.role-isolation@r1',
            originPracticeId: 'role-handoff',
            title: '多角色授权与拒绝零写入隔离',
            verdict: 'covered',
            adaptedGuidance: '保持双盲提交隔离与仲裁终态锁定。',
          },
        ],
      },
      L4: {
        libraryEdition: 2,
        matchedCurated: [
          {
            id: 'curated-cand_1234',
            version: 'curated-v2',
            title: '盲审分歧转争议队列模式',
            guidance: '两位质检员结论不一致时自动转入 disputed 状态等待仲裁。',
          },
        ],
      },
    },
    slices: {
      intakeChecks: [{ sourceId: 'security_review', text: 'Confirm blind visibility before both reviews finish.' }],
      contractRules: [{ sourceId: 'security_review', kind: 'rule', text: 'Prevent duplicate review by same reviewer.' }],
      verificationChecks: [{ sourceId: 'security_review', kind: 'boundary', text: 'Verify reviewer B cannot read reviewer A draft.' }],
      uiHints: {
        patternId: 'role-workflow-review',
        themePreset: 'clean-saas',
        accent: 'indigo',
        density: 'comfortable',
        navigationHint: 'sidebar',
        layoutMode: 'suggested',
        lockShell: false,
        patterns: ['role-handoff'],
        layoutGuidelines: ['Keep submission form in modal and row actions inline.'],
      },
      processHints: {
        methodologySignals: [{ methodologyId: 'hybrid_iterative_v_model', boost: 1, sourceId: 'security_review', reason: 'High-assurance review gate' }],
        taskCriteriaByComponent: {
          'ARCH-SECURITY': [{ sourceId: 'security_review', text: 'Enforce role-scoped query isolation.' }],
        },
        templateEdges: [
          { sourceComponent: 'ARCH-SECURITY', targetComponent: 'QA-QUALITY', sourceId: 'security_review', reason: 'Security gate precedes QA sign-off.' },
        ],
        deliveryEvidence: [{ sourceId: 'security_review', text: 'Attach negative cross-role access proof.' }],
      },
    },
    revisions: [
      { kind: 'baseline', round: 0, specNumber: 1, packHash: '1'.repeat(64), matchedTemplates: ['security_review'], at: '2026-12-29T10:00:00.000Z' },
      { kind: 'adapt', round: 1, specNumber: 2, packHash: 'c'.repeat(64), summary: { covered: 5, missing: 1, conflict: 0 }, at: '2026-12-29T10:30:00.000Z' },
    ],
  }
  return { catalog, templateCatalog, uiPatternCatalog, guidancePack }
}

test('template and UI pattern catalog search helpers filter accurately without touching searchPractices', () => {
  const { catalog, templateCatalog, uiPatternCatalog } = sampleKnowledgeFixture()
  assert.equal(searchPractices(catalog, '角色', 'ui').length, 1)
  assert.equal(searchTemplates(templateCatalog, '', 'all', 'all').length, 4)
  assert.equal(searchTemplates(templateCatalog, '', 'E', 'all').map((r) => r.id).join(','), 'inventory_management')
  assert.equal(searchTemplates(templateCatalog, '', 'all', 'module-bc').map((r) => r.id).join(','), 'v_model')
  assert.equal(searchTemplates(templateCatalog, 'blind', 'D', 'module-a').map((r) => r.id).join(','), 'security_review')
  assert.equal(searchUiPatterns(uiPatternCatalog, 'compact-erp').map((r) => r.id).join(','), 'multi-subsystem-platform')
  assert.equal(searchUiPatterns(uiPatternCatalog, 'indigo').map((r) => r.id).join(','), 'role-workflow-review')
})

test('GuidancePackPanel renders L1-L4 provenance, 5-module matrix, matches/exclusions, and evolution cleanly in zh and en', () => {
  const { catalog, templateCatalog, uiPatternCatalog, guidancePack } = sampleKnowledgeFixture()
  const layers = summarizeGuidanceLayers(guidancePack, templateCatalog, uiPatternCatalog)
  assert.equal(layers.L1.totalTemplates, 59)
  assert.equal(layers.L1.totalUiPatterns, 5)
  assert.equal(layers.L2.matchedTemplatesCount, 1)
  assert.equal(layers.L2.excludedTemplatesCount, 1)
  assert.equal(layers.L3.round, 1)
  assert.equal(layers.L4.libraryEdition, 2)

  const matrix = summarizeGuidanceMatrix(guidancePack)
  assert.equal(matrix.length, 5)
  assert.ok(matrix.every((row) => row.active))

  const htmlZh = renderToStaticMarkup(React.createElement(GuidancePackPanel, {
    guidancePack, templateCatalog, uiPatternCatalog, catalog, openPractice: () => {}, t: zh,
  }))
  assert.match(htmlZh, /data-testid="guidance-pack-panel"/)
  assert.match(htmlZh, /data-testid="guidance-l1-l4-bar"/)
  assert.match(htmlZh, /59 模板 · 18 实践 · 4 UI · 5 模式卡/)
  assert.match(htmlZh, /Round 1/)
  assert.match(htmlZh, /L\^v2/)
  assert.match(htmlZh, /Module A-1/)
  assert.match(htmlZh, /Module A-2/)
  assert.match(htmlZh, /Module A-3/)
  assert.match(htmlZh, /Module A-4/)
  assert.match(htmlZh, /Module B\/C/)
  assert.match(htmlZh, /role-workflow-review/)
  assert.match(htmlZh, /建议布局/)
  assert.doesNotMatch(htmlZh, /壳层锁定/)
  assert.match(htmlZh, /ARCH-SECURITY → QA-QUALITY/)
  assert.match(htmlZh, /mobile_app/)
  assert.match(htmlZh, /data-testid="guidance-revisions-section"/)

  const htmlEn = renderToStaticMarkup(React.createElement(GuidancePackPanel, {
    guidancePack, templateCatalog, uiPatternCatalog, catalog, openPractice: () => {}, t: en,
  }))
  assert.match(htmlEn, /59 templates · 18 practices · 4 UI · 5 patterns/)
  assert.match(htmlEn, /End-to-end 5-module coverage matrix/)
  assert.match(htmlEn, /Matched items &amp; explicit exclusions/)
  assert.match(htmlEn, /Guidance pack evolution/)
  assert.match(htmlEn, /Suggested layout/)
  assert.doesNotMatch(htmlEn, /Shell locked/)
})

test('Catalog renders practices, templates (59), and UI pattern cards (5) sub-views', () => {
  const { catalog, templateCatalog, uiPatternCatalog } = sampleKnowledgeFixture()
  const baseProps = {
    catalog, templateCatalog, uiPatternCatalog,
    query: '', setQuery: () => {}, edition: 'current', setEdition: () => {}, chosen: '', t: zh,
  }
  const practicesHtml = renderToStaticMarkup(React.createElement(Catalog, { ...baseProps, initialSubView: 'practices' }))
  assert.match(practicesHtml, /data-testid="catalog-view-practices"/)
  assert.match(practicesHtml, /data-testid="catalog-view-templates"/)
  assert.match(practicesHtml, /data-testid="catalog-view-ui-patterns"/)
  assert.match(practicesHtml, /搜索实践/)

  const templatesHtml = renderToStaticMarkup(React.createElement(Catalog, { ...baseProps, initialSubView: 'templates' }))
  assert.match(templatesHtml, /data-testid="template-catalog-list"/)
  assert.match(templatesHtml, /security_review/)
  assert.match(templatesHtml, /inventory_management/)

  const patternsHtml = renderToStaticMarkup(React.createElement(Catalog, { ...baseProps, initialSubView: 'ui-patterns' }))
  assert.match(patternsHtml, /data-testid="ui-pattern-catalog-list"/)
  assert.match(patternsHtml, /role-workflow-review/)
  assert.match(patternsHtml, /multi-subsystem-platform/)
})

test('Server knowledge & delivery endpoints return unified guidancePack with zero writes on empty projects and 0 model calls', async () => {
  const { createApp } = await import('../../server/index.mjs')
  const { seedLibrary } = await import('../../kernel/test/kernel-library-fixture.mjs')
  using temp = mkdtempDisposableSync(join(tmpdir(), 'guidance-ui-srv-'))
  let modelCalls = 0
  const app = createApp({
    dataRoot: temp.path,
    engine: 'v2',
    newTrialBackend: 'kernel',
    loadEnv: false,
    modelClient: { chat: async () => { modelCalls++; throw new Error('Unexpected model call') } },
  })
  await app.listen({ port: 0 })
  try {
    const createRes = await fetch(`${app.baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: '双盲质检测试' }),
    })
    const { project } = await createRes.json()
    const projectDir = app.store.projectDir(project.id)

    // 1. Empty project: zero writes, <projectDir>/kernel must NOT be created
    const emptyKnowledge = await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/kernel?view=knowledge`).then((r) => r.json())
    assert.ok(!existsSync(join(projectDir, 'kernel')), 'Empty project GET ?view=knowledge must not create kernel/ dir')
    assert.equal(emptyKnowledge.templateCatalog.total, 59)
    assert.ok(emptyKnowledge.uiPatternCatalog)
    assert.ok(emptyKnowledge.guidancePack)
    assert.equal(emptyKnowledge.guidancePack.schema, 'aisep-guidance-pack/1')
    assert.ok(emptyKnowledge.guidancePack.moduleCoverage)

    // 2. Seeded project: knowledge & delivery share same guidancePack, adapt refreshes guidance-pack.json
    seedLibrary(projectDir)
    const seededKnowledge = await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/kernel?view=knowledge`).then((r) => r.json())
    const delivery = await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/delivery`).then((r) => r.json())
    assert.equal(seededKnowledge.guidancePack.packHash, delivery.guidancePack.packHash)
    assert.ok(Array.isArray(seededKnowledge.guidancePack.revisions))

    const adaptRes = await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/knowledge`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'adapt', feedback: '补充角色隔离复核' }),
    }).then((r) => r.json())
    assert.equal(adaptRes.ok, true)
    assert.equal(adaptRes.adaptation.round, 1)
    assert.equal(adaptRes.guidancePack.round, 1)
    assert.ok(existsSync(join(projectDir, 'kernel', 'guidance-pack.json')))
    const persisted = JSON.parse(readFileSync(join(projectDir, 'kernel', 'guidance-pack.json'), 'utf8'))
    assert.equal(persisted.round, 1)
    assert.equal(persisted.packHash, adaptRes.guidancePack.packHash)
    assert.ok(persisted.layers.L2.matchedUiPattern.patternId)
    assert.equal(modelCalls, 0)
  } finally {
    await app.close()
  }
})

test('KernelTrial persists guidance-pack.json and lightweight guidanceSummary on submit and refreshes T_p^(r+1) on adopt', async () => {
  const { createKernelTrial } = await import('../../server/core/kernel-trial.mjs')
  const { exampleExpectations } = await import('../../kernel/test/expectation-simulation.mjs')
  const spec0 = JSON.parse(readFileSync(new URL('../../kernel/test/fixtures/board/L0.json', import.meta.url), 'utf8'))
  const spec1 = JSON.parse(readFileSync(new URL('../../kernel/test/fixtures/board/L1.json', import.meta.url), 'utf8'))
  const html = '<html><body><main>ok</main></body></html>'
  using temp = mkdtempDisposableSync(join(tmpdir(), 'guidance-trial-loop-'))
  const outputs = [spec0, html, spec1, html]
  const modelClient = {
    async chat(turns) {
      const data = JSON.parse(turns.at(-1).content)
      const next = data.sources ? exampleExpectations(data) : outputs.shift()
      return { content: typeof next === 'string' ? next : JSON.stringify(next), usage: { total_tokens: 12 } }
    },
  }
  const trial = createKernelTrial(temp.path, { modelClient, inspect: async () => ({ controls: [] }) })
  try {
    const t1 = await trial.submit({ requestId: 'r1', text: spec0.sources.at(-1).text })
    assert.equal(t1.status, 'prototype')
    assert.ok(t1.result.guidanceSummary?.packHash)
    assert.equal(t1.result.guidanceSummary.round, 0)
    assert.ok(existsSync(join(temp.path, 'kernel', 'guidance-pack.json')))
    const packV1 = JSON.parse(readFileSync(join(temp.path, 'kernel', 'guidance-pack.json'), 'utf8'))
    assert.equal(packV1.specNumber, 1)

    await trial.submit({ requestId: 'r2', text: spec1.sources.at(-1).text })
    trial.action({ method: 'adopt', session: trial.view().kernel.session })
    const packV2 = JSON.parse(readFileSync(join(temp.path, 'kernel', 'guidance-pack.json'), 'utf8'))
    assert.equal(packV2.specNumber, 2)
    assert.equal(packV2.round, 1)
  } finally {
    trial.close()
  }
})
