import React, { useEffect, useId, useRef, useState } from 'react'
import {
  ArrowClockwise, ArrowUpRight, BookOpen, CaretRight, FileCode, Folder, MagnifyingGlass, Package,
} from '@phosphor-icons/react'
import { api, base, blockedChange } from './kernel-client.mjs'
import {
  catalogEntry, changedLines, deliveryPackages, fileGroups, libraryText, packageRelation, practiceKey, roundTime,
  ruleLocation, searchPractices, searchTemplates, searchUiPatterns, summarizeGuidanceLayers, summarizeGuidanceMatrix,
  templateCategoryCode, uiPatternEntries,
} from './kernel-library.mjs'
import { findingText, measurementText } from './ProductDesign.jsx'
import { KernelDeliveryEvidence } from './KernelDeliveryEvidence.jsx'
import './kernel-library.css'

function useLibraryRead(projectId, parameters, revision) {
  const query = new URLSearchParams(Object.entries(parameters).filter(([, value]) => value))
  const url = projectId ? `${base(projectId)}/kernel?${query}` : ''
  const [attempt, retry] = useState(0)
  const [response, setResponse] = useState(null)
  useEffect(() => {
    if (!url) return
    const controller = new AbortController()
    api(url, { signal: controller.signal }).then(
      (data) => { if (!controller.signal.aborted) setResponse({ url, revision, attempt, data }) },
      (error) => { if (!controller.signal.aborted) setResponse({ url, revision, attempt, error }) },
    )
    return () => controller.abort()
  }, [url, revision, attempt])
  const matched = response?.url === url && response.revision === revision && response.attempt === attempt
  return { ...(matched && response), loading: !!url && !matched, retry: () => retry(n => n + 1) }
}

function modelRevision(model) {
  const kernel = model?.kernel
  return [kernel?.session, kernel?.working?.hash, kernel?.working?.revision, kernel?.current?.request, kernel?.current?.appearances?.at(-1),
    kernel?.preview?.request, model?.turns?.at(-1)?.requestId].join(':')
}

function LoadState({ result, t, onUnavailable, unavailableLabel }) {
  if (result.loading) return <p className="kl-empty" role="status">{t('读取中…', 'Loading…')}</p>
  if (!result.error) return null
  const unavailable = result.error.code === 'SOURCE_REVISION_UNAVAILABLE'
  return (
    <div className="kl-empty" role="status">
      <p>{unavailable ? t('此修订已不可用。', 'This revision is unavailable.') : t('暂时无法读取。', 'Could not load this view.')}</p>
      <button type="button" onClick={unavailable && onUnavailable ? onUnavailable : result.retry}>
        {unavailable && onUnavailable ? unavailableLabel : t('重试', 'Retry')}
      </button>
    </div>
  )
}

function headingTime(at, t) {
  const label = roundTime(at, t)
  return label && <time dateTime={at}>{label}</time>
}

function Pill({ children, tone = '' }) {
  return <span className="kl-pill" data-tone={tone || undefined}>{children}</span>
}

function Hash({ value }) {
  return value ? <code title={value}>{value.slice(0, 12)}</code> : <span>—</span>
}

function DisclosureTitle({ children }) {
  return <><CaretRight size={13} className="kl-caret" aria-hidden="true" />{children}</>
}

const revisionLabel = ({ number, state, presentationOnly }, t) => {
  const base = state === 'preview' ? t('预览', 'Preview')
    : state === 'current' ? t('已采用', 'Adopted') : t('历史', 'History')
  return `${base} · V${number}${presentationOnly ? t(' · 外观', ' · Appearance') : ''}`
}

function PracticeDetails({ row, t }) {
  const fields = [
    ['scope', t('适用条件', 'Applies when')], ['guidance', t('做法', 'Guidance')],
    ['basis', t('依据和理由', 'Basis and rationale')], ['exceptions', t('例外', 'Exceptions')],
    ['check', t('验证办法', 'How to check')],
  ]
  return (
    <div className="kl-detail">
      <dl className="kl-pairs">
        {fields.map(([key, label]) => row[key] && <div key={key}><dt>{label}</dt><dd>{libraryText(row[key], t)}</dd></div>)}
        <div><dt>{t('来源', 'Source')}</dt><dd><code>{row.source}</code></dd></div>
        {row.reviewedOn && <div><dt>{t('复核日期', 'Reviewed')}</dt><dd>{row.reviewedOn}</dd></div>}
        <div><dt>{row.revision ? t('资料修订 SHA-256', 'Source revision SHA-256') : 'SHA-256'}</dt>
          <dd><code>{row.revision ?? row.hash}</code></dd></div>
      </dl>
      {!!row.sources?.length && <ul className="kl-references">
        {row.sources.map(({ label, url }) => <li key={url || label}>
          {/^(?:https?):\/\//iu.test(url) ? <a href={url} target="_blank" rel="noreferrer">{label}<ArrowUpRight size={12} aria-hidden="true" /></a> : label}
        </li>)}
      </ul>}
    </div>
  )
}

function TemplateCatalogView({ templateCatalog, query, setQuery, category, setCategory, layer, setLayer, t }) {
  const rows = searchTemplates(templateCatalog, query, category, layer)
  return <>
    <div className="kl-tools">
      <label className="kl-search">
        <MagnifyingGlass size={16} aria-hidden="true" />
        <input type="search" value={query} onChange={e => setQuery(e.target.value)}
          aria-label={t('搜索模板', 'Search templates')}
          placeholder={t('搜索模板 ID、类别、条款或适用条件', 'Search template ID, category, clauses or scope')} />
      </label>
      <select value={category} onChange={e => setCategory(e.target.value)} aria-label={t('模板类别', 'Template category')}>
        <option value="all">{t('全部类别 (A–E)', 'All categories (A–E)')}</option>
        <option value="A">{t('A · 通用生命周期', 'A · Generic lifecycle')}</option>
        <option value="B">{t('B · 项目类型', 'B · Project types')}</option>
        <option value="C">{t('C · 阶段规范', 'C · Phase-specific')}</option>
        <option value="D">{t('D · 质量安全运维', 'D · Quality / Security / DevOps')}</option>
        <option value="E">{t('E · 企业领域', 'E · Domain enterprise')}</option>
      </select>
      <select value={layer} onChange={e => setLayer(e.target.value)} aria-label={t('归属层级', 'Target layer')}>
        <option value="all">{t('全部模块层级', 'All layers')}</option>
        <option value="module-a">{t('Module A · 需求与原型', 'Module A · Product & prototype')}</option>
        <option value="module-bc">{t('Module B/C · 过程与交付', 'Module B/C · Process & delivery')}</option>
        <option value="scope-review-only">{t('范围审阅专用', 'Scope review only')}</option>
      </select>
    </div>
    <p className="kl-result-count" role="status">
      {t(`${rows.length} / ${templateCatalog?.total ?? rows.length} 份工程模板`, `${rows.length} / ${templateCatalog?.total ?? rows.length} engineering templates`)}
    </p>
    {rows.length ? <ul className="kl-rows" data-testid="template-catalog-list">
      {rows.map((row) => (
        <li key={row.id}>
          <details>
            <summary className="kl-practice-summary">
              <DisclosureTitle>
                <span><strong>{row.title || row.id}</strong><code>{row.id}</code></span>
                <span className="kl-badges">
                  <Pill>{templateCategoryCode(row.category)}</Pill>
                  <Pill tone={row.layer === 'module-a' ? 'accent' : row.layer === 'scope-review-only' ? 'warn' : ''}>
                    {row.layer === 'module-a' ? 'Module A' : row.layer === 'module-bc' ? 'Module B/C' : t('范围审阅', 'Scope review')}
                  </Pill>
                </span>
              </DisclosureTitle>
            </summary>
            <div className="kl-detail">
              <dl className="kl-pairs">
                {(row.categoryLabel || row.category) && <div><dt>{t('类别', 'Category')}</dt><dd>{row.categoryLabel || row.category}</dd></div>}
                {row.consumption && <div><dt>{t('消费级别', 'Consumption')}</dt><dd><code>{row.consumption}</code></dd></div>}
                {(row.scope || row.appliesWhen) && <div><dt>{t('适用条件', 'Applies when')}</dt><dd>{row.scope || row.appliesWhen}</dd></div>}
                {Array.isArray(row.sections) && row.sections.length > 0 && (
                  <div><dt>{t('标准章节', 'Sections')}</dt><dd><code>{row.sections.join(', ')}</code></dd></div>
                )}
                {Array.isArray(row.extraClauses) && row.extraClauses.length > 0 && (
                  <div><dt>{t('操作子条款', 'Extra clauses')}</dt><dd><code>{row.extraClauses.map((c) => (typeof c === 'string' ? c : (c.heading || c.slug || c.id))).join(', ')}</code></dd></div>
                )}
              </dl>
            </div>
          </details>
        </li>
      ))}
    </ul> : <p className="kl-empty">{t('没有匹配的工程模板。', 'No templates matched.')}</p>}
  </>
}

function UiPatternCatalogView({ uiPatternCatalog, query, setQuery, t }) {
  const allRows = uiPatternEntries(uiPatternCatalog)
  const rows = searchUiPatterns(uiPatternCatalog, query)
  return <>
    <div className="kl-tools">
      <label className="kl-search">
        <MagnifyingGlass size={16} aria-hidden="true" />
        <input type="search" value={query} onChange={e => setQuery(e.target.value)}
          aria-label={t('搜索 UI 模式卡', 'Search UI patterns')}
          placeholder={t('搜索模式 ID、导航布局、主题预设或适用条件', 'Search pattern ID, navigation, preset or rules')} />
      </label>
    </div>
    <p className="kl-result-count" role="status">
      {t(`${rows.length} / ${allRows.length} 套商业 UI 模式卡`, `${rows.length} / ${allRows.length} desktop UI pattern cards`)}
    </p>
    {rows.length ? <ul className="kl-rows" data-testid="ui-pattern-catalog-list">
      {rows.map((row) => (
        <li key={row.id}>
          <details>
            <summary className="kl-practice-summary">
              <DisclosureTitle>
                <span><strong>{t(row.title || row.id, row.titleEn || row.title || row.id)}</strong><code>{row.id}</code></span>
                <span className="kl-badges">
                  {row.navigation && <Pill tone="accent">{row.navigation}</Pill>}
                  {row.themePreset && <Pill>{row.themePreset}</Pill>}
                </span>
              </DisclosureTitle>
            </summary>
            <div className="kl-detail">
              <div className="kl-pattern-tokens">
                {row.themePreset && <Pill>{t(`预设 ${row.themePreset}`, `Preset ${row.themePreset}`)}</Pill>}
                {row.accent && <Pill>{t(`主色 ${row.accent}`, `Accent ${row.accent}`)}</Pill>}
                {row.density && <Pill>{t(`密度 ${row.density}`, `Density ${row.density}`)}</Pill>}
                {row.radius && <Pill>{t(`圆角 ${row.radius}`, `Radius ${row.radius}`)}</Pill>}
                {row.createPlacement && <Pill>{t(`创建入口 ${row.createPlacement}`, `Create ${row.createPlacement}`)}</Pill>}
                {row.rowActionPlacement && <Pill>{t(`行内动作 ${row.rowActionPlacement}`, `Row actions ${row.rowActionPlacement}`)}</Pill>}
              </div>
              <dl className="kl-pairs" style={{ marginTop: 8 }}>
                {row.appliesWhen && <div><dt>{t('适用特征', 'Applies when')}</dt><dd>{typeof row.appliesWhen === 'string' ? row.appliesWhen : JSON.stringify(row.appliesWhen)}</dd></div>}
                {row.version && <div><dt>{t('版本', 'Version')}</dt><dd><code>{row.version}</code></dd></div>}
              </dl>
              {Array.isArray(row.layoutGuidelines) && row.layoutGuidelines.length > 0 && (
                <ul className="kl-references">
                  {row.layoutGuidelines.map((line, i) => <li key={i}>{line}</li>)}
                </ul>
              )}
            </div>
          </details>
        </li>
      ))}
    </ul> : <p className="kl-empty">{t('没有匹配的 UI 模式卡。', 'No UI pattern cards matched.')}</p>}
  </>
}

export function Catalog({ catalog, templateCatalog, uiPatternCatalog, query, setQuery, edition, setEdition, chosen, t, initialSubView = 'practices' }) {
  const [subView, setSubView] = useState(initialSubView)
  const [tplQuery, setTplQuery] = useState('')
  const [tplCategory, setTplCategory] = useState('all')
  const [tplLayer, setTplLayer] = useState('all')
  const [patQuery, setPatQuery] = useState('')
  const effectiveSubView = chosen ? 'practices' : subView
  const rows = searchPractices(catalog, query, edition)
  const target = useRef(null)
  useEffect(() => {
    if (chosen) {
      setSubView('practices')
      if (target.current) target.current.scrollIntoView({ block: 'nearest' })
    }
  }, [chosen])

  const templateCount = templateCatalog?.total ?? templateCatalog?.entries?.length ?? 0
  const uiPatternCount = uiPatternEntries(uiPatternCatalog).length
  const currentPracticeCount = (catalog?.entries ?? []).filter(r => !r.version || r.version === catalog?.current).length
  const hasExtendedCatalogs = templateCount > 0 || uiPatternCount > 0

  return <>
    {hasExtendedCatalogs && (
      <div className="kl-subswitch" role="group" aria-label={t('全库分类视图', 'Catalog sections')}>
        <button type="button" data-testid="catalog-view-practices" aria-pressed={effectiveSubView === 'practices'}
          onClick={() => setSubView('practices')}>
          {t(`工程实践 (${currentPracticeCount > 4 ? `${currentPracticeCount - 4}+4` : currentPracticeCount})`,
            `Practices (${currentPracticeCount > 4 ? `${currentPracticeCount - 4}+4` : currentPracticeCount})`)}
        </button>
        {templateCount > 0 && (
          <button type="button" data-testid="catalog-view-templates" aria-pressed={effectiveSubView === 'templates'}
            onClick={() => setSubView('templates')}>
            {t(`工程模板 (${templateCount})`, `Templates (${templateCount})`)}
          </button>
        )}
        {uiPatternCount > 0 && (
          <button type="button" data-testid="catalog-view-ui-patterns" aria-pressed={effectiveSubView === 'ui-patterns'}
            onClick={() => setSubView('ui-patterns')}>
            {t(`UI 模式卡 (${uiPatternCount})`, `UI Patterns (${uiPatternCount})`)}
          </button>
        )}
      </div>
    )}
    {effectiveSubView === 'templates' && templateCount > 0 ? (
      <TemplateCatalogView
        templateCatalog={templateCatalog}
        query={tplQuery}
        setQuery={setTplQuery}
        category={tplCategory}
        setCategory={setTplCategory}
        layer={tplLayer}
        setLayer={setTplLayer}
        t={t}
      />
    ) : effectiveSubView === 'ui-patterns' && uiPatternCount > 0 ? (
      <UiPatternCatalogView
        uiPatternCatalog={uiPatternCatalog}
        query={patQuery}
        setQuery={setPatQuery}
        t={t}
      />
    ) : <>
      <div className="kl-tools">
        <label className="kl-search">
          <MagnifyingGlass size={16} aria-hidden="true" />
          <input type="search" value={query} onChange={e => setQuery(e.target.value)}
            aria-label={t('搜索实践', 'Search practices')} placeholder={t('搜索标题、条件或做法', 'Search titles, conditions or guidance')} />
        </label>
        <select value={edition} onChange={e => setEdition(e.target.value)} aria-label={t('实践版本', 'Practice edition')}>
          <option value="current">{t('当前版', 'Current edition')} · {catalog.current}</option>
          <option value="all">{t('全部版本', 'All editions')}</option>
          <option value="ui">{t('界面实践', 'Interface practices')}</option>
          {catalog.editions.map(version => <option key={version}>{version}</option>)}
        </select>
      </div>
      <p className="kl-result-count" role="status">{t(`${rows.length} 条实践`, `${rows.length} practices`)}</p>
      {rows.length ? <ul className="kl-rows">
        {rows.map(row => {
          const key = practiceKey(row)
          return <li key={key} ref={key === chosen ? target : undefined}>
            <details open={key === chosen}>
              <summary className="kl-practice-summary">
                <DisclosureTitle>
                  <span><strong>{libraryText(row.title, t)}</strong><code>{row.id}</code></span>
                  <Pill tone={row.version === catalog.current ? 'accent' : ''}>
                    {row.version ?? t('界面实践', 'Interface practice')}
                  </Pill>
                </DisclosureTitle>
              </summary>
              <PracticeDetails {...{ row, t }} />
            </details>
          </li>
        })}
      </ul> : <p className="kl-empty">{t('没有匹配的实践。', 'No practices matched.')}</p>}
    </>}
  </>
}

export function GuidancePackPanel({ guidancePack, templateCatalog, uiPatternCatalog, catalog, openPractice, t }) {
  if (!guidancePack) {
    return <p className="kl-empty" data-testid="guidance-pack-panel">
      {t('当前项目尚未装配工程指导包 T_p。', 'No project guidance pack T_p has been assembled yet.')}
    </p>
  }
  const summary = summarizeGuidanceLayers(guidancePack, templateCatalog, uiPatternCatalog)
  const matrix = summarizeGuidanceMatrix(guidancePack)
  const l2 = guidancePack.layers?.L2 ?? {}
  const l3 = guidancePack.layers?.L3 ?? {}
  const l4 = guidancePack.layers?.L4 ?? {}
  const matchedTemplates = Array.isArray(l2.matchedTemplates) ? l2.matchedTemplates : []
  const excludedTemplates = Array.isArray(l2.excludedTemplates) ? l2.excludedTemplates : []
  const matchedPractices = Array.isArray(l2.matchedPractices) ? l2.matchedPractices : []
  const activePractices = matchedPractices.filter((item) => item?.status !== 'excluded')
  const excludedPractices = matchedPractices.filter((item) => item?.status === 'excluded')
  const matchedUiPractices = Array.isArray(l2.matchedUiPractices) ? l2.matchedUiPractices : []
  const matchedUiPattern = l2.matchedUiPattern ?? null
  const localRules = Array.isArray(l3.localRules) ? l3.localRules : []
  const matchedCurated = Array.isArray(l4.matchedCurated) ? l4.matchedCurated : []
  const revisions = Array.isArray(guidancePack.revisions) ? guidancePack.revisions : []

  return (
    <div className="kl-guidance" data-testid="guidance-pack-panel">
      <div className="kl-guidance-meta">
        <Pill tone="accent">{`T_p^(r${summary.L3.round})`}</Pill>
        <span>{t(`规格 V${guidancePack.specNumber ?? 0}`, `Spec V${guidancePack.specNumber ?? 0}`)}</span>
        <span>SHA-256 <Hash value={guidancePack.packHash} /></span>
        <span className="kl-precedence">
          {t('优先级：L1 原话 > L2 实答 > L3 指导包 > L4 可逆默认', 'Precedence: L1 Request > L2 Answers > L3 T_p > L4 Defaults')}
        </span>
      </div>

      {/* L1 - L4 Provenance Strip */}
      <div className="kl-layer-bar" data-testid="guidance-l1-l4-bar" aria-label={t('L1 到 L4 分层溯源', 'L1 to L4 provenance')}>
        <div className="kl-layer-card">
          <div className="kl-layer-card-head">
            <span className="kl-layer-tag">L1</span>
            <span className="kl-layer-title">{t('共享基线', 'Shared baseline')}</span>
          </div>
          <div className="kl-layer-metric">
            {t(`${summary.L1.totalTemplates} 模板 · ${summary.L1.totalPractices} 实践 · ${summary.L1.totalUiPractices} UI · ${summary.L1.totalUiPatterns} 模式卡`,
              `${summary.L1.totalTemplates} templates · ${summary.L1.totalPractices} practices · ${summary.L1.totalUiPractices} UI · ${summary.L1.totalUiPatterns} patterns`)}
          </div>
          <div className="kl-layer-sub">
            {t(`含 ${summary.L1.totalSkills} 项只读技能规范`, `${summary.L1.totalSkills} built-in skills`)}
          </div>
        </div>

        <div className="kl-layer-card">
          <div className="kl-layer-card-head">
            <span className="kl-layer-tag">L2</span>
            <span className="kl-layer-title">{t('本轮命中', 'Turn selection')}</span>
          </div>
          <div className="kl-layer-metric">
            {t(`${summary.L2.matchedTemplatesCount} 模板 · ${summary.L2.matchedPracticesCount} 实践 · ${summary.L2.matchedUiPracticesCount} UI`,
              `${summary.L2.matchedTemplatesCount} templates · ${summary.L2.matchedPracticesCount} practices · ${summary.L2.matchedUiPracticesCount} UI`)}
          </div>
          <div className="kl-layer-sub">
            {summary.L2.matchedUiPatternId
              ? t(`模式卡 ${summary.L2.matchedUiPatternId} · 排除 ${summary.L2.excludedTemplatesCount + summary.L2.excludedPracticesCount}`,
                `Pattern ${summary.L2.matchedUiPatternId} · ${summary.L2.excludedTemplatesCount + summary.L2.excludedPracticesCount} excluded`)
              : t(`显式排除 ${summary.L2.excludedTemplatesCount + summary.L2.excludedPracticesCount} 项`,
                `${summary.L2.excludedTemplatesCount + summary.L2.excludedPracticesCount} explicitly excluded`)}
          </div>
        </div>

        <div className="kl-layer-card">
          <div className="kl-layer-card-head">
            <span className="kl-layer-tag">L3</span>
            <span className="kl-layer-title">{t('项目适配', 'Project adaptation')}</span>
          </div>
          <div className="kl-layer-metric">
            {`Round ${summary.L3.round}`}
          </div>
          <div className="kl-layer-sub">
            {t(`已覆盖 ${summary.L3.covered} · 待补充 ${summary.L3.missing} · 冲突 ${summary.L3.conflict}`,
              `Covered ${summary.L3.covered} · Missing ${summary.L3.missing} · Conflict ${summary.L3.conflict}`)}
          </div>
        </div>

        <div className="kl-layer-card">
          <div className="kl-layer-card-head">
            <span className="kl-layer-tag">L4</span>
            <span className="kl-layer-title">{t('共享库演进', 'Shared evolution')}</span>
          </div>
          <div className="kl-layer-metric">
            {`L^v${summary.L4.libraryEdition}`}
          </div>
          <div className="kl-layer-sub">
            {t(`命中已沉淀 ${summary.L4.matchedCuratedCount} 条`, `${summary.L4.matchedCuratedCount} curated matched`)}
          </div>
        </div>
      </div>

      {/* 5-Module Coverage Matrix */}
      <section className="kl-block" style={{ marginTop: 0 }} data-testid="guidance-module-matrix">
        <h4>{t('全链路 5 处生效矩阵', 'End-to-end 5-module coverage matrix')}</h4>
        <div className="kl-matrix">
          {matrix.map((row) => (
            <details key={row.key} className="kl-matrix-row" open={row.active && row.key === 'ui'}>
              <summary className="kl-matrix-summary">
                <DisclosureTitle>
                  <span className="kl-matrix-head">
                    <span className="kl-matrix-code">{row.code}</span>
                    <strong>{t(row.labelZh, row.labelEn)}</strong>
                    {row.key === 'ui' && row.patternId && <code>{row.patternId}</code>}
                    {row.key === 'ui' && (row.layoutMode === 'user-preserved' || row.preservedLayout
                      ? <Pill tone="good">{t('用户保留布局', 'User-preserved layout')}</Pill>
                      : <Pill>{t('建议布局', 'Suggested layout')}</Pill>)}
                  </span>
                  <Pill tone={row.active ? 'good' : ''}>
                    {row.active ? t(`生效 · ${row.count} 项`, `Active · ${row.count}`) : t('未触发', 'Inactive')}
                  </Pill>
                </DisclosureTitle>
              </summary>
              <div className="kl-matrix-body">
                {row.key === 'ui' ? (
                  <>
                    <div className="kl-pattern-tokens">
                      {row.navigationHint && <Pill>{t(`导航 ${row.navigationHint}`, `Nav ${row.navigationHint}`)}</Pill>}
                      {row.themePreset && <Pill>{t(`预设 ${row.themePreset}`, `Preset ${row.themePreset}`)}</Pill>}
                      {row.accent && <Pill>{t(`主色 ${row.accent}`, `Accent ${row.accent}`)}</Pill>}
                      {row.density && <Pill>{t(`密度 ${row.density}`, `Density ${row.density}`)}</Pill>}
                      {row.patterns.map((pat) => <Pill key={pat} tone="accent">{pat}</Pill>)}
                    </div>
                    {row.items.length > 0 ? (
                      <ul className="kl-slice-list">
                        {row.items.map((line, i) => <li key={i}>{typeof line === 'string' ? line : line.text}</li>)}
                      </ul>
                    ) : <p className="kl-muted" style={{ marginTop: 4 }}>{t('仅应用确定性模式卡壳层。', 'Deterministic pattern shell only.')}</p>}
                  </>
                ) : row.key === 'orchestration' ? (
                  <>
                    {row.methodologySignals.length > 0 && (
                      <div style={{ marginBottom: 6 }}>
                        <strong style={{ fontSize: 12 }}>{t('方法论信号', 'Methodology signals')}</strong>
                        <ul className="kl-slice-list">
                          {row.methodologySignals.map((sig, i) => (
                            <li key={i}>
                              <code>{sig.methodologyId}</code>
                              <Pill tone="accent">{`+${sig.boost ?? 1}`}</Pill>
                              {sig.sourceId && <code>{sig.sourceId}</code>}
                              {sig.reason && <span className="kl-muted">{sig.reason}</span>}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {row.templateEdges.length > 0 && (
                      <div style={{ marginBottom: 6 }}>
                        <strong style={{ fontSize: 12 }}>
                          {t(`模板先序依赖边 E_template (${row.templateEdges.length} 条规划 / ${row.activeWorkflowTemplateEdges} 条图谱生效)`,
                            `Template edges E_template (${row.templateEdges.length} planned / ${row.activeWorkflowTemplateEdges} active)`)}
                        </strong>
                        <ul className="kl-slice-list">
                          {row.templateEdges.map((edge, i) => (
                            <li key={i}>
                              <code>{`${edge.sourceComponent || edge.sourceTaskId} → ${edge.targetComponent || edge.targetTaskId}`}</code>
                              {edge.sourceId && <Pill>{edge.sourceId}</Pill>}
                              {edge.reason && <span className="kl-muted">{edge.reason}</span>}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {row.criteriaCount > 0 && (
                      <div style={{ marginBottom: 6 }}>
                        <strong style={{ fontSize: 12 }}>{t(`组件任务验收增强 (${row.criteriaCount} 条)`, `Task acceptance criteria (${row.criteriaCount})`)}</strong>
                        <ul className="kl-slice-list">
                          {Object.entries(row.taskCriteriaByComponent).flatMap(([comp, list]) =>
                            (Array.isArray(list) ? list : []).map((item, idx) => (
                              <li key={`${comp}-${idx}`}>
                                <code>{comp}</code>
                                {item.sourceId && <Pill>{item.sourceId}</Pill>}
                                <span>{item.text}</span>
                              </li>
                            )),
                          )}
                        </ul>
                      </div>
                    )}
                    {row.deliveryEvidence.length > 0 && (
                      <div>
                        <strong style={{ fontSize: 12 }}>{t('交付证据清单', 'Delivery evidence')}</strong>
                        <ul className="kl-slice-list">
                          {row.deliveryEvidence.map((item, i) => (
                            <li key={i}>
                              {item.sourceId && <code>{item.sourceId}</code>}
                              <span>{item.text}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {!row.active && <p className="kl-muted">{t('本轮未触发过程模板增强。', 'No process template hints active for this round.')}</p>}
                  </>
                ) : row.items.length > 0 ? (
                  <ul className="kl-slice-list">
                    {row.items.map((item, i) => (
                      <li key={i}>
                        {item.sourceId && <code>{item.sourceId}</code>}
                        {item.kind && <Pill>{item.kind}</Pill>}
                        <span>{item.text}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="kl-muted">{t('本轮无增量条目，沿用项目原话与基础契约规范。', 'No extra slice items for this round.')}</p>
                )}
              </div>
            </details>
          ))}
        </div>
      </section>

      {/* Matched & Excluded Provenance Details */}
      <section className="kl-block" style={{ marginTop: 0 }} data-testid="guidance-matches-section">
        <h4>{t('命中与显式排除明细', 'Matched items & explicit exclusions')}</h4>

        {matchedTemplates.length > 0 && (
          <div style={{ marginTop: 6 }}>
            <p className="kl-result-count" style={{ padding: '2px 0 4px' }}>
              {t(`命中工程模板 (${matchedTemplates.length})`, `Matched templates (${matchedTemplates.length})`)}
            </p>
            <ul className="kl-rows kl-trace">
              {matchedTemplates.map((tpl) => (
                <li key={tpl.id}>
                  <div className="kl-trace-row">
                    <div>
                      <strong>{tpl.title || tpl.id}</strong>
                      <code>{tpl.id}{tpl.category ? ` · ${tpl.category}` : ''}</code>
                      {tpl.reason && <p>{tpl.reason}</p>}
                      {Array.isArray(tpl.clauses) && tpl.clauses.length > 0 && (
                        <p className="kl-muted">{t('操作子条款：', 'Clauses: ')}<code>{tpl.clauses.join(', ')}</code></p>
                      )}
                    </div>
                    <div className="kl-badges">
                      <Pill tone="accent">{tpl.layer === 'module-a' ? 'Module A' : 'Module B/C'}</Pill>
                      {(tpl.matchedBy ?? []).map((src) => <Pill key={src} tone="good">{src}</Pill>)}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {matchedUiPattern && (
          <div style={{ marginTop: 8 }}>
            <p className="kl-result-count" style={{ padding: '2px 0 4px' }}>{t('命中 UI 模式卡', 'Matched UI pattern card')}</p>
            <div className="kl-trace-row" style={{ padding: '6px 0', borderBottom: '1px solid var(--kl-line)' }}>
              <div>
                <strong>{t(matchedUiPattern.title || matchedUiPattern.patternId || matchedUiPattern.id, matchedUiPattern.titleEn || matchedUiPattern.title || matchedUiPattern.patternId || matchedUiPattern.id)}</strong>
                <code>{matchedUiPattern.patternId || matchedUiPattern.id}</code>
                {matchedUiPattern.reason && <p>{matchedUiPattern.reason}</p>}
              </div>
              <div className="kl-badges">
                {matchedUiPattern.navigation && <Pill tone="accent">{matchedUiPattern.navigation}</Pill>}
                {matchedUiPattern.themePreset && <Pill>{matchedUiPattern.themePreset}</Pill>}
                {guidancePack.slices?.uiHints?.layoutMode === 'user-preserved' || guidancePack.slices?.uiHints?.preservedLayout
                  ? <Pill tone="good">{t('用户保留布局', 'User-preserved layout')}</Pill>
                  : <Pill>{t('建议布局', 'Suggested layout')}</Pill>}
              </div>
            </div>
          </div>
        )}

        {(activePractices.length > 0 || matchedUiPractices.length > 0) && (
          <div style={{ marginTop: 8 }}>
            <p className="kl-result-count" style={{ padding: '2px 0 4px' }}>
              {t(`命中实践 (${activePractices.length + matchedUiPractices.length})`, `Matched practices (${activePractices.length + matchedUiPractices.length})`)}
            </p>
            <ul className="kl-rows kl-trace">
              {activePractices.map((row, i) => (
                <li key={`${row.id}-${row.version}-${i}`}>
                  <div className="kl-trace-row">
                    <div>
                      <strong>
                        {catalog && openPractice
                          ? <PracticeLink {...{ row, catalog, openPractice, t }} />
                          : (row.title || row.id)}
                      </strong>
                      <code>{row.id}{row.version ? ` · ${row.version}` : ''}</code>
                      {row.reason && <p>{row.reason}</p>}
                    </div>
                    <div className="kl-badges">
                      {row.purpose && <Pill>{row.purpose}</Pill>}
                      <Pill tone="good">{t('命中', 'Matched')}</Pill>
                    </div>
                  </div>
                </li>
              ))}
              {matchedUiPractices.map((row) => (
                <li key={`ui-${row.id}`}>
                  <div className="kl-trace-row">
                    <div>
                      <strong>{row.title || row.id}</strong>
                      <code>{row.id}</code>
                      {row.reason && <p>{row.reason}</p>}
                    </div>
                    <Pill tone="accent">{t('界面实践', 'UI practice')}</Pill>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {(localRules.length > 0 || matchedCurated.length > 0) && (
          <div style={{ marginTop: 8 }}>
            <p className="kl-result-count" style={{ padding: '2px 0 4px' }}>
              {t(`L3 局部适配 (${localRules.length}) 与 L4 沉淀实践 (${matchedCurated.length})`,
                `L3 local rules (${localRules.length}) & L4 curated (${matchedCurated.length})`)}
            </p>
            <ul className="kl-rows kl-trace">
              {localRules.map((rule) => (
                <li key={rule.id}>
                  <div className="kl-trace-row">
                    <div>
                      <strong>{rule.title}</strong>
                      <code>{rule.id}</code>
                      {rule.adaptedGuidance && <p>{rule.adaptedGuidance}</p>}
                    </div>
                    <Pill tone={rule.verdict === 'covered' ? 'good' : 'warn'}>L3-adapt</Pill>
                  </div>
                </li>
              ))}
              {matchedCurated.map((item) => (
                <li key={item.id}>
                  <div className="kl-trace-row">
                    <div>
                      <strong>{item.title}</strong>
                      <code>{item.id}{item.version ? ` · ${item.version}` : ''}</code>
                      {item.guidance && <p>{item.guidance}</p>}
                    </div>
                    <Pill tone="accent">L4-curated</Pill>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {(excludedTemplates.length > 0 || excludedPractices.length > 0) && (
          <div style={{ marginTop: 8 }} data-testid="guidance-exclusions">
            <p className="kl-result-count" style={{ padding: '2px 0 4px' }}>
              {t(`显式排除 (${excludedTemplates.length + excludedPractices.length})`, `Explicit exclusions (${excludedTemplates.length + excludedPractices.length})`)}
            </p>
            <ul className="kl-rows kl-trace">
              {excludedTemplates.map((item, i) => (
                <li key={`ex-tpl-${item.id}-${i}`}>
                  <div className="kl-trace-row">
                    <div>
                      <code>{item.id}</code>
                      {item.reason && <p>{item.reason}</p>}
                    </div>
                    <Pill tone="warn">{t('模板排除', 'Excluded template')}</Pill>
                  </div>
                </li>
              ))}
              {excludedPractices.map((item, i) => (
                <li key={`ex-pr-${item.id}-${i}`}>
                  <div className="kl-trace-row">
                    <div>
                      <code>{item.id}</code>
                      {item.reason && <p>{item.reason}</p>}
                    </div>
                    <Pill tone="warn">{t('实践排除', 'Excluded practice')}</Pill>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Evolution History T_p^(0) -> T_p^(r) */}
      <section className="kl-block" style={{ marginTop: 0 }} data-testid="guidance-revisions-section">
        <h4>{t('指导包演进历史 T_p^(0) → T_p^(r)', 'Guidance pack evolution T_p^(0) → T_p^(r)')}</h4>
        {revisions.length ? (
          <ul className="kl-revision-list">
            {revisions.map((rev, idx) => (
              <li key={`${rev.kind}-${rev.round}-${rev.requestId || idx}`}>
                <div className="kl-badges">
                  <Pill tone={idx === revisions.length - 1 ? 'accent' : ''}>{`r${rev.round}`}</Pill>
                  <Pill>
                    {rev.kind === 'adapt' ? t('Adapt 适配', 'Adapt')
                      : rev.kind === 'turn' ? t('轮次生成', 'Turn') : t('初始基线', 'Baseline')}
                  </Pill>
                  <span>{`V${rev.specNumber ?? 0}`}</span>
                  {rev.packHash && <Hash value={rev.packHash} />}
                </div>
                <div className="kl-badges">
                  {Array.isArray(rev.matchedTemplates) && rev.matchedTemplates.length > 0 && (
                    <span className="kl-muted">{rev.matchedTemplates.join(', ')}</span>
                  )}
                  {rev.summary && (
                    <span className="kl-muted">
                      {t(`覆盖 ${rev.summary.covered} / 待补 ${rev.summary.missing} / 冲突 ${rev.summary.conflict}`,
                        `Cov ${rev.summary.covered} / Miss ${rev.summary.missing} / Conf ${rev.summary.conflict}`)}
                    </span>
                  )}
                  {rev.at && headingTime(rev.at, t)}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="kl-muted">{t('尚未记录多轮指导包演进。', 'No multi-round guidance revisions recorded yet.')}</p>
        )}
      </section>
    </div>
  )
}

function PracticeLink({ row, catalog, openPractice, t }) {
  const entry = catalogEntry(catalog, row)
  const title = entry ? libraryText(entry.title, t) : row.title || row.id
  return entry ? <button type="button" className="kl-link" onClick={() => openPractice(entry)}>
    {title}<ArrowUpRight size={12} aria-hidden="true" />
  </button> : title
}

function ProjectTrace({ round, catalog, openPractice, t }) {
  const { trace, review } = round
  return <section className="kl-block">
    <h4>{review === 'productReview' ? t('产品复核用材', 'Product review inputs') : t('当轮检索记录', 'Recorded retrieval')}</h4>
    {trace.length ? <ul className="kl-rows kl-trace">
      {trace.map((row, i) => <li key={`${row.id}-${row.version}-${i}`}>
        <div className="kl-trace-row">
          <div>
            <strong><PracticeLink {...{ row, catalog, openPractice, t }} /></strong>
            {row.id && <code>{row.id}{row.version ? ` · ${row.version}` : ''}</code>}
            {row.reason && <p>{row.reason}</p>}
          </div>
          {row.status === 'excluded' ? <Pill>{t('排除', 'Excluded')}</Pill>
            : row.status === 'provided' ? <Pill tone="good">{t('供复核', 'Provided')}</Pill>
              : <Pill tone="warn">{t('发送无记录', 'Sending unrecorded')}</Pill>}
        </div>
        {row.purpose === 'recommend' && <p className="kl-muted">{t('可用于核对首项', 'Eligible to check the first option')}</p>}
      </li>)}
    </ul> : <p className="kl-muted">{t('本轮无检索或送审记录。', 'No retrieval or review inputs recorded for this request.')}</p>}
  </section>
}

function Question({ q, catalog, openPractice, hasSubmission, t }) {
  const recommendation = q.recommendation
  const practice = recommendation?.practice
  const available = practice && catalogEntry(catalog, practice)
  return <div className="kl-question">
    <h5>{q.text || q.id}</h5>
    <p className="kl-answer"><span>{t('实答', 'Submitted answer')}</span>{q.answer || t('本轮无实答', 'No answer in this request')}</p>
    <details><summary><DisclosureTitle>{t('题目选项与首项依据', 'Options and basis for the first option')}</DisclosureTitle></summary>
      <ol className="kl-options">
        {q.options.map(option => <li key={option.id}>
          <span>{option.text}</span>
          {q.optionId === option.id && <Pill tone="good">{t('与实答相同', 'Matches submitted text')}</Pill>}
          {hasSubmission && q.answer && q.optionId !== option.id && <Pill>{t('非实答', 'Other option')}</Pill>}
        </li>)}
      </ol>
      {recommendation && <div className="kl-recommendation">
        <Pill tone={available ? 'accent' : ''}>{available ? t('首项有实践依据', 'Practice-backed first option')
          : practice ? t('首项引用无法在全库核对', 'First-option reference is unavailable in the catalog')
          : recommendation.kind === 'ai' ? t('首项为 AI 建议', 'AI-suggested first option') : t('首项依据未记录', 'First-option basis unrecorded')}</Pill>
        {practice && <p><PracticeLink row={practice} {...{ catalog, openPractice, t }} /> <code>{practice.version}</code></p>}
        {recommendation.reason && <p>{recommendation.reason}</p>}
      </div>}
    </details>
  </div>
}

function RuleEvidence({ round, navigate, t }) {
  return <section className="kl-block">
    <h4>{t('规则引用', 'Rule citations')}</h4>
    {round.rules?.length ? <ul className="kl-rows kl-rules">
      {round.rules.map(({ kind, id, path, requestId, number, sources, next }) => <li key={`${requestId}:${path}`}>
        <div className="kl-rule-actions">
          <button type="button" className="kl-link" onClick={() => navigate('dsl', { requestId, kind, id, path })}>
            <code>{path}</code><ArrowUpRight size={12} aria-hidden="true" />
          </button>
          {requestId !== round.requestId && <Pill>{`V${number}`}</Pill>}
          <button type="button" onClick={() => navigate('delivery', { requestId, kind, id, path, file: 'contract.json' })}>
            {t('源码', 'Source')}
          </button>
        </div>
        {sources.map(source => <div className="kl-citation" key={source.id}>
          <code>{source.id}</code>
          <span>{source.origin.from === 'answer' ? t('逐字实答', 'Exact answer') : source.origin.from === 'submission'
            ? t('整组实答', 'Combined answers') : t('逐字原话', 'Exact request')}</span>
          <q>{source.text}</q>
        </div>)}
        {next && <button type="button" className="kl-link" onClick={() => navigate('changes', { requestId: next.requestId, kind, id, path })}>
          {`V${next.number} · `}{next.change === 'removed' ? t('规则已移除', 'Rule removed')
            : next.change === 'citations' ? t('引用有变化', 'Citations changed') : t('规则有变化', 'Rule changed')}
          <ArrowUpRight size={12} aria-hidden="true" />
        </button>}
      </li>)}
    </ul> : <p className="kl-muted">{t('本轮无可核对的逐条引用。', 'No rule-level citation could be linked to this request.')}</p>}
  </section>
}

function ProjectRounds({ rounds, active, choose, catalog, openPractice, navigate, t }) {
  if (!rounds.length) return <p className="kl-empty">{t('项目还没有请求记录。', 'This project has no requests yet.')}</p>
  return <ul className="kl-rows kl-timeline" aria-label={t('项目知识时间线', 'Project knowledge timeline')}>
    {[...rounds].reverse().map(round => {
      const opened = round.requestId === active
      const label = round.number ? revisionLabel(round, t)
        : round.interrupted ? t('制页中断', 'Page interrupted')
          : round.status === 'blocked' ? t('尚未落实', 'Unresolved')
            : round.status === 'clarification' ? t('题卡', 'Questions') : t('请求', 'Request')
      return <li key={round.requestId}>
        <button type="button" className="kl-round" aria-expanded={opened} onClick={() => choose(opened ? '' : round.requestId)}>
          <DisclosureTitle>
            <span className="kl-round-title">
              <strong>{round.text || round.requestId}</strong>
              <span>{headingTime(round.at, t)}</span>
            </span>
            <Pill tone={round.state === 'current' ? 'accent' : round.state === 'preview' ? 'warn' : ''}>{label}</Pill>
          </DisclosureTitle>
        </button>
        {opened && <div className="kl-round-body">
          {round.text && <blockquote>{round.text}</blockquote>}
          <ProjectTrace {...{ round, catalog, openPractice, t }} />
          {!!(round.questions.length || round.unmatchedAnswers.length) && <section className="kl-block">
            <h4>{t('题卡与实答', 'Questions and submitted answers')}</h4>
            {round.cardRequestId && <button type="button" className="kl-link" onClick={() => choose(round.cardRequestId)}>
              {t('打开原题卡轮次', 'Open the original question request')}<ArrowUpRight size={12} aria-hidden="true" />
            </button>}
            {round.questions.map((q, index) => <Question key={`${q.id}-${index}`} hasSubmission={!!round.cardRequestId}
              {...{ q, catalog, openPractice, t }} />)}
            {round.unmatchedAnswers.map((a, i) => <p key={`${a.questionId}-${i}`} className="kl-answer">
              <span>{t('无题目关联的实答', 'Answer without a question link')}</span>{a.text}
            </p>)}
          </section>}
          {!!round.visual.length && <section className="kl-block">
            <h4>{t('留存的界面实践', 'Recorded interface guidance')}</h4>
            <ul className="kl-references">{round.visual.map((item, i) => <li key={i}>{item}</li>)}</ul>
          </section>}
          <RuleEvidence {...{ round, navigate, t }} />
          <p className="kl-request-id">{t('请求', 'Request')} <code>{round.requestId}</code></p>
        </div>}
      </li>
    })}
  </ul>
}

function SkillsManager({ t }) {
  const [policy, setPolicy] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    api('/api/system-policy')
      .then((res) => setPolicy(res.policy || res))
      .catch(() => setPolicy(null))
      .finally(() => setLoading(false))
  }, [])

  async function toggleSkill(skillId, enabled) {
    if (!policy || saving) return
    const nextSkills = (policy.skills || []).map((s) => (s.id === skillId ? { ...s, enabled } : s))
    const nextPolicy = { ...policy, skills: nextSkills }
    setPolicy(nextPolicy)
    setSaving(true)
    setNotice('')
    try {
      const res = await api('/api/system-policy', { method: 'PUT', body: nextPolicy })
      setPolicy(res.policy || res)
      setNotice(t('技能状态已保存；实际调用请查看运行记录。', 'Skill state saved. Check run records for actual calls.'))
    } catch {
      setPolicy(policy)
      setNotice(t('保存失败，请稍后重试。', 'Failed to save skill state.'))
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <p className="kl-empty">{t('正在读取内置技能…', 'Loading skills…')}</p>
  const skills = Array.isArray(policy?.skills) ? policy.skills : []
  if (!skills.length) return <p className="kl-empty">{t('暂无已注册技能。', 'No skills registered yet.')}</p>
  return (
    <div data-testid="developer-skills-manager" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {notice && <p className="kl-result-count" role="status">{notice}</p>}
      <ul className="kl-rows">
        {skills.map((skill) => (
          <li key={skill.id} style={{ padding: '12px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <strong>{t(skill.name, skill.nameEn || skill.name)}</strong>
                <code>{skill.id}</code>
                <Pill tone={skill.enabled !== false ? 'accent' : ''}>
                  {skill.enabled !== false ? t('已启用', 'Enabled') : t('已停用', 'Disabled')}
                </Pill>
              </div>
              <p style={{ margin: '4px 0 0', fontSize: 12.5, color: '#475569' }}>{skill.description}</p>
              {Array.isArray(skill.extensions) && skill.extensions.length > 0 && (
                <div style={{ marginTop: 4, fontSize: 11.5, color: '#64748b' }}>
                  {t('支持格式：', 'Extensions: ')}<code>{skill.extensions.join(', ')}</code>
                </div>
              )}
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, cursor: 'pointer', flexShrink: 0 }}>
              <input
                type="checkbox"
                disabled={saving}
                checked={skill.enabled !== false}
                onChange={(e) => toggleSkill(skill.id, e.target.checked)}
              />
              {t('启用', 'Active')}
            </label>
          </li>
        ))}
      </ul>
    </div>
  )
}

function PracticeEvolutionPanel({ projectId, adaptation, evolution, onRefresh, t }) {
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState('')
  const [notice, setNotice] = useState('')

  const diff = adaptation?.current?.diff || adaptation?.liveDiff
  const suggestions = adaptation?.current?.candidateSuggestions?.length
    ? adaptation.current.candidateSuggestions
    : (adaptation?.liveSuggestions || [])
  const candidates = evolution?.candidates || []
  const promoted = evolution?.promoted || []

  async function runAction(body, tag, okText) {
    if (!projectId || busy) return
    setBusy(tag)
    setNotice('')
    try {
      await api(`${base(projectId)}/knowledge`, { method: 'POST', body })
      setNotice(okText)
      if (tag === 'adapt') setNote('')
      onRefresh?.()
      onDeliveryChange?.(item.id, tag)
    } catch (err) {
      setNotice(err.message || t('操作失败', 'Action failed'))
    } finally {
      setBusy('')
    }
  }

  return (
    <div data-testid="practice-evolution-panel" style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 12.5 }}>
      {notice && <p className="kl-result-count" role="status">{notice}</p>}

      {/* Section 1: Project-Local Multi-Round Adaptation T_p^(r+1) */}
      <section className="kl-block" style={{ margin: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <strong>{t(`项目级实践适配 T_p (第 ${adaptation?.round ?? 0} 轮)`, `Project-Local Adaptation T_p (Round ${adaptation?.round ?? 0})`)}</strong>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {diff?.summary && <>
              <Pill tone="good">{t(`已覆盖 ${diff.summary.covered}`, `Covered ${diff.summary.covered}`)}</Pill>
              <Pill tone={diff.summary.missing ? 'warn' : ''}>{t(`待补充 ${diff.summary.missing}`, `Missing ${diff.summary.missing}`)}</Pill>
              <Pill tone={diff.summary.conflict ? 'warn' : ''}>{t(`冲突 ${diff.summary.conflict}`, `Conflict ${diff.summary.conflict}`)}</Pill>
            </>}
          </div>
        </div>
        <p style={{ margin: '6px 0 8px', color: 'var(--muted, #64748b)' }}>
          {t('项目局部适配严格隔离在当前项目内，绝不自动改变共享实践库默认值（论文 §3.2 式 2）。',
            'Project-local adaptations remain isolated to this project and never alter shared defaults automatically (Paper §3.2 Eq. 2).')}
        </p>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t('可选：记录本轮反馈或特化说明…', 'Optional adaptation feedback note…')}
            style={{ flex: 1, minWidth: 200, padding: '5px 8px', fontSize: 12, borderRadius: 6, border: '1px solid var(--border, #cbd5e1)' }}
          />
          <button
            type="button"
            className="btn primary"
            data-testid="practice-adapt-btn"
            disabled={!!busy}
            onClick={() => runAction({ action: 'adapt', feedback: note }, 'adapt', t('✓ 已生成新一轮项目级实践适配记录。', '✓ Recorded new project adaptation round.'))}
          >
            {busy === 'adapt' ? t('适配中…', 'Adapting…') : t('执行本轮 Adapt', 'Run Adapt Round')}
          </button>
        </div>

        {diff?.checks?.length > 0 && (
          <ul className="kl-rows">
            {diff.checks.map((chk) => (
              <li key={chk.id} style={{ padding: '8px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <div>
                  <strong>{chk.title}</strong>
                  <div style={{ fontSize: 11.5, color: 'var(--muted, #64748b)', marginTop: 2 }}>{chk.note}</div>
                </div>
                <Pill tone={chk.verdict === 'covered' ? 'good' : 'warn'}>
                  {chk.verdict === 'covered' ? t('已覆盖', 'Covered') : chk.verdict === 'missing' ? t('待补充', 'Missing') : t('冲突', 'Conflict')}
                </Pill>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Section 2: Extractable Reusable Candidates */}
      {suggestions.length > 0 && (
        <section className="kl-block" style={{ margin: 0 }}>
          <strong>{t(`可沉淀的通用实践建议（${suggestions.length} 项）`, `Reusable Pattern Suggestions (${suggestions.length})`)}</strong>
          <ul className="kl-rows" style={{ marginTop: 8 }}>
            {suggestions.map((sug) => (
              <li key={sug.key} style={{ padding: '10px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                <div>
                  <strong>{sug.title}</strong>
                  <div style={{ fontSize: 11.5, color: 'var(--muted, #64748b)', marginTop: 2 }}>{sug.scope}</div>
                  <div style={{ fontSize: 11.5, marginTop: 3 }}>{sug.guidance}</div>
                </div>
                <button
                  type="button"
                  className="btn ghost"
                  disabled={!!busy}
                  onClick={() => runAction({ action: 'proposeCandidate', candidate: sug }, `prop-${sug.key}`, t('✓ 已提交至共享实践库待审队列。', '✓ Proposed to shared library review queue.'))}
                  style={{ flexShrink: 0 }}
                >
                  {t('提交为候选', 'Propose')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Section 3: Shared Curated Library Review Queue L^(v) */}
      <section className="kl-block" style={{ margin: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <strong>{t(`共享实践库评审与演进（当前版 L^v${evolution?.libraryEdition ?? 1}）`, `Shared Practice Library Evolution (L^v${evolution?.libraryEdition ?? 1})`)}</strong>
          <Pill tone="accent">{t(`已沉淀 ${promoted.length} 条`, `${promoted.length} curated`)}</Pill>
        </div>
        {candidates.length === 0 ? (
          <p className="kl-muted" style={{ marginTop: 6 }}>{t('暂无待审候选。点击上方「提交为候选」后，须经人工评审批准才会升版入库。', 'No pending candidates. Propose a verified pattern above and explicitly review before promotion.')}</p>
        ) : (
          <ul className="kl-rows" style={{ marginTop: 8 }}>
            {candidates.map((cand) => (
              <li key={cand.id} style={{ padding: '10px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <strong>{cand.title}</strong>
                    <Pill tone={cand.status === 'approved' ? 'good' : cand.status === 'rejected' ? 'warn' : 'accent'}>
                      {cand.status === 'approved' ? t('已批准入库', 'Promoted') : cand.status === 'rejected' ? t('已拒绝', 'Rejected') : t('待评审', 'Pending')}
                    </Pill>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--muted, #64748b)', marginTop: 2 }}>{cand.scope}</div>
                </div>
                {cand.status === 'pending' && (
                  <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="btn primary"
                      disabled={!!busy}
                      onClick={() => runAction({ action: 'reviewCandidate', candidateId: cand.id, decision: 'approved' }, `ok-${cand.id}`, t('✓ 已批准并升版入共享实践库。', '✓ Approved and promoted to next library edition.'))}
                    >{t('批准入库', 'Approve')}</button>
                    <button
                      type="button"
                      className="btn ghost"
                      disabled={!!busy}
                      onClick={() => runAction({ action: 'reviewCandidate', candidateId: cand.id, decision: 'rejected' }, `no-${cand.id}`, t('已拒绝该候选。', 'Candidate rejected.'))}
                    >{t('拒绝', 'Reject')}</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

export function KernelKnowledge({ model, t, projectId, focus = {}, navigate }) {
  const result = useLibraryRead(projectId, { view: 'knowledge' }, modelRevision(model))
  const [tab, setTab] = useState('')
  const [openRound, setOpenRound] = useState(null)
  const [query, setQuery] = useState('')
  const [edition, setEdition] = useState('current')
  const [chosen, setChosen] = useState('')
  useEffect(() => {
    setTab(focus.requestId ? 'project' : '')
    setOpenRound(null)
  }, [focus.requestId, projectId])
  const { catalog, rounds, adaptation, evolution, guidancePack, templateCatalog, uiPatternCatalog } = result.data ?? {}
  const activeTab = tab || (rounds?.length ? 'project' : 'catalog')
  const active = openRound ?? focus.requestId ?? rounds?.at(-1)?.requestId
  function openPractice(row) {
    setEdition(row.version ?? 'ui')
    setQuery(row.id)
    setChosen(practiceKey(row))
    setTab('catalog')
  }
  return <section className="kernel-library" aria-label={t('知识库', 'Knowledge library')}>
    <header className="kl-header"><h2><BookOpen size={19} aria-hidden="true" />{t('知识库', 'Knowledge library')}</h2></header>
    <LoadState {...{ result, t }} />
    {catalog && <>
      <div className="kl-switch" role="group" aria-label={t('知识与技能视图', 'Knowledge & skills views')}>
        <button type="button" aria-pressed={activeTab === 'project'} onClick={() => setTab('project')}>{t('项目时间线', 'Project timeline')}</button>
        <button type="button" data-testid="knowledge-guidance-tab" aria-pressed={activeTab === 'guidance'} onClick={() => setTab('guidance')}>
          {t('指导包 T_p', 'Guidance T_p')}
        </button>
        <button type="button" aria-pressed={activeTab === 'catalog'} onClick={() => setTab('catalog')}>{t('实践全库', 'Practice catalog')}</button>
        <button type="button" data-testid="knowledge-evolution-tab" aria-pressed={activeTab === 'evolution'} onClick={() => setTab('evolution')}>{t('演化与候选 (Adapt)', 'Evolution (Adapt)')}</button>
        <button type="button" data-testid="knowledge-skills-tab" aria-pressed={activeTab === 'skills'} onClick={() => setTab('skills')}>{t('内置技能 (Skills)', 'Skills')}</button>
      </div>
      {activeTab === 'project' ? <ProjectRounds {...{ rounds, active, catalog, openPractice, navigate, t }} choose={setOpenRound} />
        : activeTab === 'guidance' ? <GuidancePackPanel {...{ guidancePack, templateCatalog, uiPatternCatalog, catalog, openPractice, t }} />
          : activeTab === 'evolution' ? <PracticeEvolutionPanel {...{ projectId, adaptation, evolution, onRefresh: result.retry, t }} />
            : activeTab === 'skills' ? <SkillsManager t={t} />
              : <Catalog {...{ catalog, templateCatalog, uiPatternCatalog, query, setQuery, edition, setEdition, chosen, t }} />}
    </>}
    {!projectId && <p className="kl-empty">{t('打开一个 Kernel 项目后查看知识库。', 'Open a Kernel project to browse the library.')}</p>}
  </section>
}

const fileOrigin = (origin, t) => ({ generated: t('生成', 'Generated'), reused: t('复用', 'Reused'), derived: t('衍生', 'Derived') })[origin]
const fileChange = (change, t) => ({ added: t('新增', 'Added'), modified: t('改写', 'Modified'), removed: t('移除', 'Removed'),
  unchanged: t('沿用', 'Retained') })[change]

function FileTree({ files, selected, choose, t }) {
  const groups = fileGroups(files)
  function entries(rows) {
    return <ul className="kl-files">
      {rows.map(file => <li key={file.path}>
        <button type="button" aria-pressed={file.path === selected} onClick={() => choose(file.path)}>
          <span className="kl-file-name"><FileCode size={15} aria-hidden="true" /><code>{file.path.split('/').at(-1)}</code></span>
          {file.change && file.change !== 'unchanged' && <span className="kl-file-change" data-change={file.change}>{fileChange(file.change, t)}</span>}
          <span className="kl-file-origin">{fileOrigin(file.origin, t)}</span>
        </button>
      </li>)}
    </ul>
  }
  return <nav className="kl-tree" aria-label={t('交付文件树', 'Delivery file tree')}>
    {groups.map(([folder, rows]) => folder ? <details key={folder}
      open={folder === 'ui' || rows.some(f => f.path === selected)}>
      <summary><DisclosureTitle><Folder size={15} aria-hidden="true" /><code>{folder}/</code></DisclosureTitle></summary>
      {entries(rows)}
    </details> : <div key="root">{entries(rows)}</div>)}
  </nav>
}

function CodeBlock({ text, location, changed, label }) {
  const selected = useRef(null)
  const scroll = useRef(null)
  useEffect(() => {
    if (selected.current) scroll.current.scrollTop = selected.current.offsetTop - 30
    else if (scroll.current) scroll.current.scrollTop = 0
  }, [text, location?.line, changed?.start])
  const lines = text.replace(/\r\n/gu, '\n').split('\n')
  if (lines.length > 1 && !lines.at(-1)) lines.pop()
  return <pre ref={scroll} className="kl-code" tabIndex={0} aria-label={label}>
    <code>{lines.map((line, i) => <span key={i} ref={i + 1 === (location?.line ?? changed?.start) ? selected : undefined}
      data-edited={i + 1 >= changed?.start && i + 1 <= changed?.end || undefined}
      className="kl-code-line" data-located={i + 1 >= location?.line && i + 1 <= (location?.endLine ?? location?.line) || undefined}>
      <span aria-hidden="true" className="kl-line-number">{i + 1}</span>{line || ' '}
    </span>)}</code>
  </pre>
}

function SourceReader({ model, projectId, listing, selected, focus, navigate, t }) {
  const [comparison, setComparison] = useState('')
  const reader = useRef(null)
  const { files, revision, previous, manifest } = listing
  const entry = files.find(f => f.path === selected)
  const compare = comparison === `${projectId}:${selected}:${manifest.releaseHash}`
  const version = useLibraryRead(entry?.hash ? projectId : null,
    { view: 'sources', requestId: revision.requestId, file: selected, compare: compare ? '1' : undefined }, manifest.releaseHash)
  const fileRevision = version.data?.revision
  const source = fileRevision && version.data.hash === entry?.hash && fileRevision.requestId === revision.requestId &&
    fileRevision.state === revision.state && fileRevision.hash === revision.hash && fileRevision.pageHash === revision.pageHash
    ? version.data : undefined
  const location = ruleLocation(focus, source?.locations)
  useEffect(() => {
    if (location) reader.current?.scrollIntoView({ block:'nearest' })
  }, [location, selected])
  const range = compare && typeof source?.before === 'string' ? changedLines(source.before, source.text) : undefined
  const alternative = selected === 'contract.json' ? 'ui/index.html' : 'contract.json'
  const canCompare = previous && entry?.change === 'modified'
  return <section ref={reader} className="kl-reader" aria-label={t('源码阅读', 'Source reader')}>
    <LoadState result={version} t={t} />
    {version.data && !source && <p className="kl-empty" role="status">{t('源码已更新，请刷新交付记录。', 'Sources changed. Refresh delivery records.')}</p>}
    {!entry && <p className="kl-empty">{t('此修订没有该文件。', 'This revision has no such file.')}</p>}
    {entry?.change === 'removed' && <div className="kl-empty">
      <p>{t('此文件已在这次修订移除。', 'This file was removed in this revision.')}</p>
      {previous?.requestId && <button type="button" onClick={() => navigate('delivery', { requestId: previous.requestId, file: selected })}>
        {t('查看上一修订', 'View previous revision')}
      </button>}
    </div>}
    {source && <>
      <div className="kl-reader-heading">
        <div><h4><code>{source.path}</code></h4>
            <p className="kl-muted">SHA-256 <Hash value={source.hash} />{entry.change && <span> · {fileChange(entry.change, t)}</span>}</p></div>
        <Pill tone={entry.available === 'snapshot' ? 'good' : ''}>
          {entry.available === 'snapshot' ? t('工作版文件', 'Snapshot file') : t('预计随包', 'Planned for export')}
        </Pill>
      </div>
      <div className="kl-reader-actions">
        {location && <button type="button" className="kl-link"
          onClick={() => navigate('dsl', { requestId: revision.requestId, kind: location.kind, id: location.id, path: `${location.kind}.${location.id}` })}>
          <code>{location.kind}.{location.id}</code><ArrowUpRight size={12} aria-hidden="true" />
        </button>}
        {['contract.json', 'ui/index.html'].includes(selected) && files.some(f => f.path === alternative && f.hash) &&
          <button type="button" onClick={() => navigate('delivery', { file: alternative })}>
            {alternative === 'contract.json' ? t('契约', 'Contract') : t('页面源码', 'Page source')}
          </button>}
        {canCompare && <button type="button" aria-pressed={compare}
          onClick={() => setComparison(compare ? '' : `${projectId}:${selected}:${manifest.releaseHash}`)}>
          {t('比较上一修订', 'Compare previous revision')}
        </button>}
      </div>
      {compare && typeof source.before === 'string' && <>
        <p className="kl-code-label">{t('上一修订', 'Previous revision')} · V{previous.number} <Hash value={entry.previousHash} /></p>
        <CodeBlock text={source.before} changed={range?.before} label={t('上一修订源码', 'Previous source')} />
        <p className="kl-code-label">{t('所选修订', 'Selected revision')} · V{revision.number}</p>
      </>}
      <CodeBlock text={source.text} location={location} changed={range?.after} label={t('所选文件源码', 'Selected file source')} />
    </>}
    {model?.kernel?.unimplemented?.length > 0 && revision.state === 'current' &&
      <p className="kl-notice">{t('项目有尚未落实的要求。', 'This project has unresolved requests.')}</p>}
  </section>
}

function SnapshotChecks({ listing, t }) {
  const { pageCheck, businessCheck, revision } = listing
  const inherited = businessCheck?.requestId && businessCheck.requestId !== revision.requestId
  return <section className="kl-block kl-checks">
    <h3>{t('工作版检查', 'Snapshot checks')}</h3>
    <dl className="kl-pairs">
      <div><dt>{t('业务规则检查', 'Business rule check')}</dt><dd>
        {businessCheck ? <><Pill tone={businessCheck.aligned && businessCheck.total > 0 ? 'good' : 'warn'}>
          {t(`${businessCheck.passed}/${businessCheck.total} 场景`, `${businessCheck.passed}/${businessCheck.total} scenarios`)}</Pill>
          {inherited && <span className="kl-muted">{t('沿用业务版记录', 'Reused from this business revision')}</span>}
          {!businessCheck.aligned && <span>{t('仍有分歧', 'Disagreements remain')}</span>}</> : t('未记录', 'Unrecorded')}
      </dd></div>
      <div><dt>{t('页面检查', 'Page check')}</dt><dd>
        {pageCheck ? <>
          <span>{pageCheck.attempts === 0 ? t('重新检查沿用页面', 'Retained page rechecked') : t('制页时已检查', 'Checked during page production')}</span>
          <Hash value={pageCheck.pageHash} />
          <span className="kl-muted">{pageCheck.sizes.length ? t('已记录视口观测', 'Viewport observations recorded') : t('视口观测无记录', 'Viewport observations unrecorded')}</span>
        </> : t('此页面修订未记录检查', 'No check recorded for this page revision')}
      </dd></div>
    </dl>
    {pageCheck && !!(pageCheck.sizes?.length || pageCheck.limitations?.length) && <details className="kl-check-details">
      <summary><DisclosureTitle>{t('页面观测详情', 'Viewport details')}</DisclosureTitle></summary>
      <ul className="kl-references">
        {(pageCheck.sizes ?? []).map(({ width, height, issues }) => <li key={`${width}×${height}`}>
          <code>{width}×${height}</code> {!Array.isArray(issues)
            ? t('问题明细未记录', 'Issue details unavailable')
            : issues.length ? issues.map((item) => findingText(item, t)).join(' · ') : t('未报告问题', 'No issues reported')}
        </li>)}
        {(pageCheck.limitations ?? []).map((limit, i) => <li key={i}>{measurementText(limit, t)}</li>)}
      </ul>
    </details>}
  </section>
}

function releaseStages(t) {
  return [
    ['acceptance', t('随包自动检查', 'Packaged automated checks')],
    ['startup', t('独立启动', 'Standalone startup')],
    ['migrationPreview', t('升级预演', 'Upgrade rehearsal')],
    ['migrationUpgrade', t('升级切换', 'Upgrade cutover')],
  ]
}

function releaseStatus(kind, entry, t, compact = false) {
  if (entry?.passed === true) {
    if (kind === 'acceptance' && entry.strictAligned === false) {
      return compact ? t('有差异', 'Differs') : t('通过但有差异', 'Passed with differences')
    }
    if (kind === 'startup') return compact ? t('已记录', 'Recorded') : t('记录到启动', 'Start recorded')
    if (kind === 'migrationUpgrade') return t('已切换', 'Switched')
    return t('通过', 'Passed')
  }
  if (entry?.passed === false) return kind === 'migrationUpgrade' ? t('切换被拒', 'Cutover blocked') : t('失败', 'Failed')
  return compact ? t('无记录', 'Unrecorded') : t('无执行记录', 'No run recorded')
}

function MigrationFacts({ entry, t }) {
  const { rows, accounts, sequences, invariants, integrity, foreignKeyErrors } = entry.stats ?? {}
  const format = (value) => Number.isFinite(value) ? value.toLocaleString(t('zh-CN', 'en-US')) : t('未知', 'Unknown')
  return <div className="kl-migration-facts">
    <span className="kl-steps-version">V{entry.from ?? '?'} → V{entry.to ?? '?'}</span>
    <span>{t(`${format(rows)} 条记录 · ${format(accounts)} 个账号`,
      `${format(rows)} ${rows === 1 ? 'row' : 'rows'} · ${format(accounts)} ${accounts === 1 ? 'account' : 'accounts'}`)}</span>
    <small>{t(`完整性 ${integrity ?? t('未知', 'Unknown')} · 外键错误 ${format(foreignKeyErrors)} · 序列 ${format(sequences)} 项 · 不变量 ${format(invariants)} 项`,
      `Integrity ${integrity ?? t('未知', 'Unknown')} · ${format(foreignKeyErrors)} foreign key errors · ${format(sequences)} ${sequences === 1 ? 'sequence' : 'sequences'} · ${format(invariants)} ${invariants === 1 ? 'invariant' : 'invariants'}`)}</small>
  </div>
}

function ReleaseCheck({ kind, title, entry, t }) {
  const { scenarios, steps, independentScenarios, independentSteps, expectationScenarios, expectationSteps } = entry ?? {}
  const extraScenarios = expectationScenarios ?? independentScenarios
  const extraSteps = expectationSteps ?? independentSteps
  const migrationReason = (kind === 'migrationPreview' || kind === 'migrationUpgrade') && {
    STALE: t('原库在核对期间发生变化。', 'The source database changed during verification.'),
    DESTINATION: t('新版已有数据目录。', 'The new version already has a data directory.'),
    SIDECAR: t('原库或预演副本存在 SQLite 日志文件。', 'The source or rehearsal copy has SQLite journal files.'),
    VERSION: t('源版或目标版的版本信息不匹配。', 'The source or target version information does not match.'),
  }[entry?.code]
  return <div><dt>{title}</dt><dd>
    {entry ? <>
      <div className="kl-check-line">
        <Pill tone={entry.passed && !(kind === 'acceptance' && entry.strictAligned === false) ? 'good' : 'warn'}>{releaseStatus(kind, entry, t)}</Pill>
        {headingTime(entry.at, t)}
        {entry.code && <code>{entry.code}</code>}
        {entry.to !== undefined && !entry.stats && <span>{t('目标', 'Target')} V{entry.to}</span>}
      </div>
      {migrationReason && <div className="kl-check-line">{migrationReason}</div>}
      {kind === 'acceptance' && <div className="kl-check-line">
        {scenarios !== undefined && steps !== undefined && <span>
          {t(`契约 ${scenarios} 案 · ${steps} 步`, `${scenarios} contract ${scenarios === 1 ? 'scenario' : 'scenarios'} · ${steps} ${steps === 1 ? 'step' : 'steps'}`)}
        </span>}
        {extraSteps !== undefined && extraScenarios > 0 ? <span>
          {t(`附加预期 ${extraScenarios} 案 · ${extraSteps} 步，独立性未知`, `${extraScenarios} additional scenarios · ${extraSteps} steps; independence unknown`)}
        </span> : <span className="kl-muted">{t('独立性未建立', 'Independence not established')}</span>}
        {entry.strictAligned === false && <span>{t('仍有核对差异', 'Differences remain')}</span>}
      </div>}
      {entry.stats && <MigrationFacts entry={entry} t={t} />}
      {entry.lastPassed && <div className="kl-prior-check">
        <div className="kl-check-line">
          <strong>{kind === 'migrationUpgrade' ? t('此前已切换', 'Earlier cutover recorded') : t('此前预演通过', 'Earlier rehearsal passed')}</strong>
          {headingTime(entry.lastPassed.at, t)}
        </div>
        <MigrationFacts entry={entry.lastPassed} t={t} />
      </div>}
    </> : <span className="kl-muted">{releaseStatus(kind, entry, t)}</span>}
  </dd></div>
}

const HANDOFF_TABS = ['HANDOFF.md', 'compiled-workflow.json', 'quality-contracts.json', 'ACCEPTANCE.md', 'handoff-manifest.json', 'harness-receipt.json']

function DeliveryOrchestrationCard({ projectId, revisionKey, t }) {
  const [record, setRecord] = useState(null)
  useEffect(() => {
    if (!projectId) return
    let cancelled = false
    api(`${base(projectId)}/delivery`).then((res) => {
      if (!cancelled) setRecord({ projectId, revisionKey, data: res })
    }).catch(() => {})
    return () => { cancelled = true }
  }, [projectId, revisionKey])

  const data = record?.projectId === projectId && record?.revisionKey === revisionKey ? record.data : null
  const wf = data?.deliveryWorkflow
  const qcs = Array.isArray(data?.qualityContracts) ? data.qualityContracts : []
  if (!wf || !revisionKey || wf.provenance?.contractHash !== revisionKey) return null

  const { processPlan, graph, bindings = [], summary } = wf
  const edgeCounts = graph?.edgeFamilyCounts || {}
  const activeFamilies = Object.entries(edgeCounts).filter(([, c]) => c > 0)

  return (
    <section className="kl-block" data-testid="module-bc-workflow-card" style={{ marginBottom: 12 }}>
      <details>
        <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>
          {t('当前已采用版的交付计划预览', 'Delivery plan preview for the current adopted revision')}
        </summary>
        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 10, fontSize: 12 }}>
          <p className="kl-muted">{t('按当前已采用规格即时编排，展示计划和候选方法；不能证明任务已执行或验收通过。实际运行请查看执行记录。', 'Compiled from the current adopted specification. This plan and candidate method do not establish task execution or acceptance; see execution records for actual runs.')}</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <Pill tone="accent">{processPlan?.methodology?.labelZh || processPlan?.methodology?.label}</Pill>
            <Pill>{t(`复杂度: ${summary.complexityTier}`, `Tier: ${summary.complexityTier}`)}</Pill>
            <Pill tone={summary.riskLevel === 'high' ? 'warn' : 'good'}>{t(`风险: ${summary.riskLevel}`, `Risk: ${summary.riskLevel}`)}</Pill>
            <Pill>{t(`Γ 规划对象覆盖: ${summary.coveredObjects}/${summary.totalObjects} (${Math.round(summary.requirementCoverageRatio * 100)}%)`, `Γ Planned object coverage: ${summary.coveredObjects}/${summary.totalObjects}`)}</Pill>
            <Pill>{t(`${summary.taskCount} 任务 · ${summary.edgeCount} 依赖边 · ${summary.waveCount} 计划波次`, `${summary.taskCount} tasks · ${summary.edgeCount} edges · ${summary.waveCount} planned waves`)}</Pill>
            <Pill tone={wf.dispatchable ? 'good' : 'warn'}>{wf.dispatchable ? t('无环可派发', 'Acyclic & Dispatchable') : t('存在阻断', 'Blocked')}</Pill>
          </div>

          {activeFamilies.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, color: 'var(--muted, #64748b)' }}>
              <span>{t('6 类依赖边分布：', 'Dependency edges: ')}</span>
              {activeFamilies.map(([family, count]) => (
                <code key={family} style={{ fontSize: 11 }}>{family}:{count}</code>
              ))}
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {(graph?.waves || []).map((wave, wIdx) => (
              <div key={wIdx} style={{
                padding: '7px 10px', borderRadius: 8,
                border: '1px solid var(--border, #e2e8f0)',
                background: 'var(--surface, #fff)',
              }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--muted, #64748b)', marginBottom: 4 }}>
                  {t(`第 ${wIdx + 1} 波（${wave.length > 1 ? `可并行 ${wave.length} 项` : '串行关键路径'}）`, `Wave ${wIdx + 1} (${wave.length})`)}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {wave.map((tid) => {
                    const b = bindings.find((x) => x.task.id === tid)
                    if (!b) return null
                    return (
                      <div key={tid} style={{
                        padding: '5px 9px', borderRadius: 7,
                        border: '1px solid #dbeafe', background: '#f8fafc',
                        display: 'flex', flexDirection: 'column', gap: 2, minWidth: 190,
                      }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'space-between' }}>
                          <code style={{ fontWeight: 600, color: '#1d4ed8' }}>{b.task.id}</code>
                          <span style={{ fontSize: 10.5, color: '#64748b' }}>{b.task.component}</span>
                        </div>
                        <div style={{ fontWeight: 500 }}>{t(b.task.titleZh || b.task.title, b.task.title)}</div>
                        <div style={{ fontSize: 11, color: '#475569' }}>
                          {t('技能：', 'Skill: ')}<code>{b.routed?.owner || '⊥'}</code>
                          {' · '}Γ:{b.task.requirementRefs?.length ?? 0}
                          {b.task.dependsOn?.length > 0 && <span> · {t('前置', 'Deps')}: {b.task.dependsOn.length}</span>}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>

          {qcs.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              <strong>{t('质量目标（含可能的基线建议，未代表实测）：', 'Quality targets (may include suggested baselines; not measurements): ')}</strong>
              {qcs.map((k) => (
                <span key={k.id} style={{ padding: '2px 8px', borderRadius: 999, background: '#eef2ff', color: '#3730a3', fontSize: 11 }}>
                  {k.label || `${k.metric} ${k.operator} ${k.target}${k.unit}`}
                </span>
              ))}
            </div>
          )}
        </div>
      </details>
    </section>
  )
}

function HarnessStrip({ harnesses = [], t }) {
  const dsh = harnesses.find((h) => h.id === 'deepseek-harness')
  if (!dsh) return null
  const tone = dsh.status === 'active' ? 'good' : 'warn'
  const badge = dsh.status === 'active' ? t('已就绪', 'Active') : t('待配密钥', 'Ready')
  return <section className="kl-block" data-testid="harness-adapter-strip" style={{ marginBottom: 12 }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12 }}>
      <strong style={{ marginRight: 4 }}>{t('编码交付引擎', 'Coding Harness')}</strong>
      <span title={dsh.description} style={{
        display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 10px', borderRadius: 999,
        border: '1px solid var(--kl-line, var(--line))',
        background: dsh.status === 'active' ? 'var(--kl-good-soft, #f0fdf4)' : 'var(--kl-stage, var(--surface))',
        color: 'var(--kl-ink, var(--ink))',
      }}>
        <span>DeepSeek Harness</span>
        <Pill tone={tone}>{badge}</Pill>
      </span>
    </div>
  </section>
}

function ReleaseRow({ item, revision, projectId, roles = [], runtime, onRefresh, onDeliveryChange, defaultOpen = false, t }) {
  const relation = packageRelation(item, revision)
  const current = relation === 'exact'
  const labels = {
    changed:t('源码已变动', 'Files changed'), incomplete:t('清单或文件不完整', 'Incomplete inventory'),
    exact:t('与审阅一致', 'Matches review'), otherPage:t('同业务版 · 其他页面', 'Same business rules · Other page'),
    otherBundle:t('规则及页面一致，包不同', 'Same rules and page, different bundle'),
    otherRevision:t('其他业务修订', 'Other business revision'), previewBytes:t('与既有包使用同版规则及页面', 'An existing bundle has the same rules and page'),
  }
  const stages = releaseStages(t)
  const checks = item.checks ?? {}
  const [busy, setBusy] = useState('')
  const [liveRuntime, setLiveRuntime] = useState(runtime || null)
  const [feedback, setFeedback] = useState(null)
  const [showAcct, setShowAcct] = useState(false)
  const [login, setLogin] = useState('admin')
  const [password, setPassword] = useState('')
  const [acctRole, setAcctRole] = useState('__all__')
  const [handoffFile, setHandoffFile] = useState('')
  const [handoffText, setHandoffText] = useState('')

  useEffect(() => { setLiveRuntime(runtime || null) }, [runtime?.running, runtime?.url])

  async function runDelivery(body, tag) {
    if (!projectId) return
    setBusy(tag)
    setFeedback(null)
    try {
      const res = await api(`${base(projectId)}/delivery`, { method: 'POST', body: { ...body, releaseId: item.id } })
      if (tag === 'start') {
        setLiveRuntime(res)
        setFeedback({ ok: true, text: t(`本机应用已运行：${res.url}`, `Local app running at ${res.url}`) })
      } else if (tag === 'stop') {
        setLiveRuntime({ running: false })
        setFeedback({ ok: true, text: t('已停止本机应用。', 'Local app stopped.') })
      } else if (tag === 'verify') {
        setFeedback({
          ok: res.passed,
          text: res.passed
            ? t(`✓ 自动检查通过（契约 ${res.report?.steps ?? 0} 步 · 独立性未建立）`,
                `✓ Automated checks passed (${res.report?.steps ?? 0} contract steps; independence not established)`)
            : t(`✕ 自动检查未通过：${res.error || JSON.stringify(res.failure || {})}`, `✕ Automated check failed: ${res.error || JSON.stringify(res.failure || {})}`),
        })
      } else if (tag === 'account') {
        setPassword('')
        setFeedback({ ok: true, text: t(`✓ 已创建本地账号 ${res.login}（${res.roles.join(' / ')}）`, `✓ Account ${res.login} created (${res.roles.join(' / ')})`) })
      }
      onRefresh?.()
      onDeliveryChange?.(item.id, tag)
    } catch (err) {
      setFeedback({ ok: false, text: err.message || t('操作失败', 'Action failed') })
    } finally {
      setBusy('')
    }
  }

  async function openHandoff(fileName) {
    if (handoffFile === fileName) { setHandoffFile(''); setHandoffText(''); return }
    setHandoffFile(fileName)
    setHandoffText(t('加载中…', 'Loading…'))
    try {
      const res = await api(`${base(projectId)}/delivery?releaseId=${encodeURIComponent(item.id)}&file=${encodeURIComponent(fileName)}`)
      setHandoffText(res.text || '')
    } catch (err) {
      setHandoffText(err.message || t('此导出包未包含该文件。', 'File not present in this release.'))
    }
  }

  const receipt = item.harnessReceipt
  const handoff = item.handoff
  const trackLabel = receipt?.track === 'B'
    ? t(`轨道 B · ${receipt.harnessId} (${receipt.strategy || 'kernel-backed'})`, `Track B · ${receipt.harnessId} (${receipt.strategy || 'kernel-backed'})`)
    : receipt?.track === 'A' ? t('本机应用 · 内核打包', 'Local app · Kernel package')
      : t('生成方式未记录', 'Generation method unrecorded')

  return <li data-release-id={item.id}>
    <details open={defaultOpen}>
      <summary className="kl-package-row"><DisclosureTitle>
        <span className="kl-package-content">
          <span className="kl-package-heading">
            <strong>{item.number ? `V${item.number}` : item.id}</strong>
            {item.releaseHash && <Hash value={item.releaseHash} />}
            <Pill tone={current ? 'accent' : ['changed', 'incomplete'].includes(relation) ? 'warn' : ''}>{labels[relation]}</Pill>
            <Pill tone={receipt?.track === 'B' ? 'accent' : ''}>{trackLabel}</Pill>
            {liveRuntime?.running && <Pill tone="good">{t(`运行中 :${liveRuntime.port}`, `Running :${liveRuntime.port}`)}</Pill>}
            <span className="kl-package-time">{headingTime(item.exportedAt, t)}</span>
          </span>
          {current && <span className="kl-release-steps">
            {stages.map(([kind, title]) => {
              const entry = checks[kind]
              const status = !entry ? 'unrecorded'
                : entry.passed && !(kind === 'acceptance' && entry.strictAligned === false) ? 'passed'
                : 'failed'
              return <span key={kind} className="kl-release-step" data-check={kind} data-status={status}>
                <span>{title}</span>
                <strong>{releaseStatus(kind, entry, t, true)}</strong>
              </span>
            })}
          </span>}
        </span>
      </DisclosureTitle></summary>

      <KernelDeliveryEvidence evidence={receipt?.deliveryEvidence} t={t} />

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '10px 0 8px' }}>
        <button type="button" className="btn ghost" disabled={!!busy} onClick={() => runDelivery({ action: 'verify' }, 'verify')}>
          {busy === 'verify' ? t('检查中…', 'Checking…') : t('运行自动检查', 'Run automated checks')}
        </button>
        {liveRuntime?.running ? <>
          <a href={liveRuntime.url} target="_blank" rel="noopener noreferrer" className="btn primary" style={{ textDecoration: 'none' }}>
            {t('打开本机应用', 'Open local app')} ↗
          </a>
          <button type="button" className="btn ghost" disabled={!!busy} onClick={() => runDelivery({ action: 'stop' }, 'stop')}>
            {busy === 'stop' ? t('停止中…', 'Stopping…') : t('停止应用', 'Stop App')}
          </button>
        </> : (
          <button type="button" className="btn primary" disabled={!!busy} onClick={() => runDelivery({ action: 'start' }, 'start')}>
            {busy === 'start' ? t('启动中…', 'Starting…') : t('启动本机应用', 'Start local app')}
          </button>
        )}
        <button type="button" className="btn ghost" onClick={() => setShowAcct((v) => !v)}>
          {t('新建本地账号', 'Add Local Account')}
        </button>
      </div>

      {showAcct && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', padding: '8px 10px', marginBottom: 8, borderRadius: 8, background: 'var(--surface-subtle, #f8fafc)', border: '1px solid var(--border, #e2e8f0)' }}>
          <input value={login} onChange={(e) => setLogin(e.target.value)} placeholder={t('账号名', 'Login')} style={{ padding: '4px 8px', width: 110, fontSize: 12 }} />
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={t('密码（>=4位）', 'Password (4+)')} style={{ padding: '4px 8px', width: 120, fontSize: 12 }} />
          <select value={acctRole} onChange={(e) => setAcctRole(e.target.value)} style={{ padding: '4px 8px', fontSize: 12 }}>
            {roles.length > 1 && <option value="__all__">{t('全部角色', 'All roles')} ({roles.join(', ')})</option>}
            {roles.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
          <button type="button" className="btn primary" disabled={!!busy || !password}
            onClick={() => runDelivery({ action: 'createAccount', login, password, roles: acctRole === '__all__' ? roles : [acctRole] }, 'account')}>
            {busy === 'account' ? t('创建中…', 'Creating…') : t('确认建号', 'Create')}
          </button>
        </div>
      )}

      {feedback && (
        <p style={{ margin: '4px 0 8px', fontSize: 12, color: feedback.ok ? '#166534' : '#b91c1c' }}>{feedback.text}</p>
      )}

      {handoff && (
        <div style={{ margin: '6px 0 10px', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border, #e2e8f0)', background: 'var(--surface, #fff)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 12 }}>
            <strong>{t('规格交接包', 'Handoff Bundle')}</strong>
            <code>{handoff.format}</code>
            <Pill>{handoff.strategy}</Pill>
            {HANDOFF_TABS.map((fname) => (
              <button key={fname} type="button" onClick={() => openHandoff(fname)} style={{
                fontSize: 11, padding: '2px 7px', borderRadius: 6, cursor: 'pointer',
                border: '1px solid var(--border, #cbd5e1)',
                background: handoffFile === fname ? '#eff6ff' : 'transparent',
                color: handoffFile === fname ? '#1d4ed8' : 'inherit',
              }}>{fname}</button>
            ))}
          </div>
          {handoffFile && (
            <pre style={{ marginTop: 8, maxHeight: 260, overflow: 'auto', fontSize: 11, lineHeight: 1.5, padding: 10, borderRadius: 6, background: '#0f172a', color: '#e2e8f0', whiteSpace: 'pre-wrap' }}>
              {handoffText}
            </pre>
          )}
        </div>
      )}

      <dl className="kl-pairs kl-package-detail">
        {stages.map(([kind, title]) => <ReleaseCheck key={kind} title={title} kind={kind} entry={checks[kind]} t={t} />)}
        <div><dt>{t('本机运行', 'Local runtime')}</dt><dd>{liveRuntime?.running ? <a href={liveRuntime.url} target="_blank" rel="noopener noreferrer">{liveRuntime.url}</a> : <span className="kl-muted">{t('未启动', 'Stopped')}</span>}</dd></div>
        <div className="kl-inventory-detail"><dt>{t('导出清单', 'Export inventory')}</dt><dd>
          <span>{item.integrity === 'legacy' ? t('旧包，按白名单重新计算', 'Legacy package, recomputed from allowlisted files')
            : item.integrity === 'verified' ? t('文件与清单相符', 'Files match the inventory') : labels[relation]}</span>
          {item.fileCount !== undefined && <span>{t(`${item.fileCount} 个文件`, `${item.fileCount} files`)} · {item.bytes} B</span>}
        </dd></div>
        <div><dt>{t('包编号', 'Package ID')}</dt><dd>{item.id ? <code>{item.id}</code> : <span>—</span>}</dd></div>
        <div><dt>{t('包 SHA-256', 'Package SHA-256')}</dt><dd>{item.releaseHash ? <code>{item.releaseHash}</code> : <span>—</span>}</dd></div>
        <div><dt>{t('页面 SHA-256', 'Page SHA-256')}</dt><dd>{item.pageHash ? <code>{item.pageHash}</code> : <span>—</span>}</dd></div>
        <div><dt>{t('界面资源 SHA-256', 'UI assets SHA-256')}</dt><dd>{item.uiHash ? <code>{item.uiHash}</code> : <span>—</span>}</dd></div>
        <div><dt>{t('扩展 SHA-256', 'Extensions SHA-256')}</dt><dd>{item.externHash ? <code>{item.externHash}</code> : <span>—</span>}</dd></div>
      </dl>
    </details>
  </li>
}

function Releases({ listing, projectId, roles, onRefresh, onDeliveryChange, t }) {
  const { releases, revision, runningReleases = {} } = listing
  const { exact, other } = deliveryPackages(releases, revision)
  const latestExact = exact.slice(0, 1)
  const olderExact = exact.slice(1)
  const releaseList = (packages, openFirst = false) => <ul className="kl-rows">
    {packages.map((item, idx) => (
      <ReleaseRow key={item.id} {...{ item, revision, projectId, roles, runtime: runningReleases[item.id], onRefresh, onDeliveryChange, defaultOpen: openFirst && idx === 0, t }} />
    ))}
  </ul>
  return <section className="kl-block kl-packages">
    <h3><Package size={17} aria-hidden="true" />{t('实际导出包', 'Exported packages')}</h3>
    {revision?.state === 'preview' && <p className="kl-delivery-note" data-tone="warn">
      {t('未采用的预览暂不能导出。', 'Adopt this preview before exporting it.')}
    </p>}
    {revision?.state !== 'preview' && !exact.length && <p className="kl-delivery-note">
      {revision ? t('所选修订暂无匹配的本机导出包。', 'No local export matches this revision yet.')
        : t('项目尚无对应的已采用修订。', 'There is no adopted revision to match.')}
    </p>}
    {!!latestExact.length && releaseList(latestExact, true)}
    {!!olderExact.length && <details className="kl-other-releases" style={{ marginTop: 8 }}>
      <summary style={{ cursor: 'pointer', fontSize: 12, color: 'var(--muted, #64748b)' }}>
        {t(`同版本历史导出（${olderExact.length} 份）`, `Earlier exports of this revision (${olderExact.length})`)}
      </summary>
      {releaseList(olderExact, false)}
    </details>}
    {!!other.length && <details className="kl-other-releases" style={{ marginTop: 8 }}>
      <summary style={{ cursor: 'pointer', fontSize: 12, color: 'var(--muted, #64748b)' }}>
        {t(`其他历史导出（${other.length} 份）`, `Other exports (${other.length})`)}
      </summary>
      {releaseList(other, false)}
    </details>}
  </section>
}

export function KernelDelivery({ model, t, projectId, focus = {}, navigate, onDeliveryChange }) {
  // An omitted selection (or null after clearing it) follows the workspace.
  // An explicit undefined is the adopted revision, as used by revision-less rule links.
  const followsWorkspace = !Object.hasOwn(focus, 'requestId') || focus.requestId === null
  const requestId = followsWorkspace ? model?.kernel?.preview?.request : focus.requestId
  const response = useLibraryRead(model?.loading ? null : projectId, { view: 'sources', requestId }, modelRevision(model))
  const received = response.data
  const latestPreview = received?.revisions?.findLast(revision => revision.state === 'preview')
  const revision = received?.revision
  const matchesRequest = requestId ? revision?.requestId === requestId : !revision || revision.state === 'current'
  const unavailable = received && (!matchesRequest || (followsWorkspace && latestPreview?.requestId !== requestId))
  const result = unavailable ? { error: { code: 'SOURCE_REVISION_UNAVAILABLE' } }
    : { ...response, loading: model?.loading || response.loading }
  const listing = result.data
  const selected = focus.file || 'contract.json'
  const chooser = useId()
  const chooseRevision = (requestId) => navigate('delivery', { requestId, kind: undefined, id: undefined, path: undefined })
  const followLabel = t('跟随当前稿', 'Follow current workspace revision')
  const pending = listing?.revision?.state === 'current' && model?.kernel?.unimplemented?.length
    ? model.kernel.unimplemented : []
  return <section className="kernel-library kl-delivery" aria-label={t('代码与交付', 'Code and delivery')}>
    <header className="kl-header">
      <h2><FileCode size={19} aria-hidden="true" />{t('代码与交付', 'Code and delivery')}</h2>
      <button type="button" title={t('刷新交付记录', 'Refresh delivery records')}
        aria-label={t('刷新交付记录', 'Refresh delivery records')} onClick={response.retry}>
        <ArrowClockwise size={16} aria-hidden="true" />
      </button>
    </header>
    <LoadState {...{ result, t }} onUnavailable={() => chooseRevision(followsWorkspace ? undefined : null)}
      unavailableLabel={followsWorkspace ? t('查看已采用版', 'View adopted revision') : followLabel} />
    {listing?.revision ? <>
      <div className="kl-revision">
        <label htmlFor={chooser}>{t('文件修订', 'Source revision')}</label>
        <select id={chooser} value={requestId ?? ''} onChange={e => chooseRevision(e.target.value || undefined)}>
          {(() => {
            const adoptedNumber = listing.revisions.find(r => r.state === 'current')?.number
            return <option value="">{t('已采用版', 'Adopted revision')}{adoptedNumber != null ? ` · V${adoptedNumber}` : ''}</option>
          })()}
          {[...listing.revisions].reverse().filter(r => r.requestId && (r.state !== 'current' || requestId === r.requestId))
            .map(r => <option value={r.requestId} key={r.requestId}>{revisionLabel(r, t)} · {r.pageHash.slice(0, 8)}</option>)}
        </select>
        <Pill tone={listing.revision.state === 'preview' ? 'warn' : 'accent'}>{revisionLabel(listing.revision, t)}</Pill>
        {!followsWorkspace && <button type="button" onClick={() => chooseRevision(null)}>{followLabel}</button>}
      </div>
      {(listing.interrupted || (!model?.kernel?.unimplemented?.length && blockedChange(model?.kernel, model?.turns ?? []))) &&
        listing.revision.state === 'current' && <p className="kl-notice">{listing.interrupted
          ? t('最近一次制页中断。下方是已采用的源码。', 'Page production was interrupted. The sources below are the adopted revision.')
          : t('最近一轮仍有要求未落实。', 'The latest request still has unresolved requirements.')}</p>}
      {!!pending.length && <div className="kl-notice">
        <strong>{t('尚未落实的要求', 'Unresolved requests')}</strong>
        <ul className="kl-references">{pending.map(item => <li key={item.requestId}>
          {item.quotes?.length ? item.quotes.join(' · ') : t('原话未定位', 'Request wording was not linked')}{' '}
          <button type="button" className="kl-link" onClick={() => navigate('changes', { requestId:item.requestId, kind:undefined, id:undefined, path:undefined })}>
            {t('查看改动', 'View change')}<ArrowUpRight size={12} aria-hidden="true" />
          </button>
        </li>)}</ul>
      </div>}
      <HarnessStrip harnesses={listing.harnesses || []} t={t} />
      <Releases {...{ listing, projectId, roles: model?.kernel?.current?.contract?.roles || [], onRefresh: response.retry, onDeliveryChange, t }} />
      {listing.revision.state === 'current' && <DeliveryOrchestrationCard projectId={projectId} revisionKey={listing.revision.hash} t={t} />}
      <dl className="kl-hashes">
        <div><dt>{t('契约 SHA-256', 'Contract SHA-256')}</dt><dd><Hash value={listing.revision.hash} /></dd></div>
        <div><dt>{t('页面 SHA-256', 'Page SHA-256')}</dt><dd><Hash value={listing.revision.pageHash} /></dd></div>
        <div><dt>{t('预计包 SHA-256', 'Expected bundle SHA-256')}</dt><dd><Hash value={listing.manifest.releaseHash} /></dd></div>
      </dl>
      <div className="kl-sources">
        <div className="kl-tree-panel">
          <h3>{t('交付文件树', 'Delivery file tree')}</h3>
          <FileTree files={listing.files} {...{ selected, t }} choose={file => navigate('delivery', { file })} />
        </div>
        <SourceReader {...{ model, projectId, listing, selected, focus, navigate, t }} />
      </div>
      <SnapshotChecks {...{ listing, t }} />
    </> : listing && <p className="kl-empty">{listing.interrupted
      ? t('制页中断，尚无已采用的源码。', 'Page production was interrupted. No adopted sources yet.')
      : t('项目还没有已采用的源码。', 'This project has no adopted sources yet.')}</p>}
    {listing && !listing.revision && !!listing.releases?.length && <Releases {...{ listing, projectId, roles: model?.kernel?.current?.contract?.roles || [], onRefresh: response.retry, onDeliveryChange, t }} />}
    {!projectId && <p className="kl-empty">{t('打开一个 Kernel 项目后查看源码。', 'Open a Kernel project to view sources.')}</p>}
  </section>
}
