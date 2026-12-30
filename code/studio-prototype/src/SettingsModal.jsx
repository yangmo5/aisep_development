import React, { useEffect, useRef, useState } from 'react'
import {
  Archive,
  ArrowCounterClockwise,
  Brain,
  Check,
  Code,
  Cpu,
  Desktop,
  Lightning,
  Moon,
  Palette,
  SlidersHorizontal,
  Sparkle,
  Sun,
  Translate,
  Trash,
  User,
  UserCircle,
  WarningCircle,
  X,
} from '@phosphor-icons/react'
import { COUNTDOWN_OPTIONS } from './studio-settings.mjs'
import {
  FALLBACK_PROVIDERS,
  formatContextWindow,
  formatEffortLevel,
  isModelSelectable,
} from './provider-catalog.mjs'
import './settings-modal.css'

const SECTIONS = [
  {
    id: 'profile',
    Icon: UserCircle,
    zh: '角色与工作模式',
    en: 'Role & Work Mode',
    descZh: '管理当前身份角色与对话展示深度，区分简洁结果与透明工程过程。',
    descEn: 'Manage your role and display depth between concise results and transparent engineering details.',
  },
  {
    id: 'models',
    Icon: Cpu,
    zh: '模型与执行引擎',
    en: 'Models & Harnesses',
    descZh: '查看或切换已连接的模型适配器，并了解可插拔 Coding Harness 接入状态。',
    descEn: 'Select ready model providers and inspect pluggable Coding Harness adapters.',
  },
  {
    id: 'execution',
    Icon: SlidersHorizontal,
    zh: '执行与确认',
    en: 'Execution & Approval',
    descZh: '控制复杂方案待确认时的倒计时行为与自主编排说明。',
    descEn: 'Configure approval countdown behavior and autonomous orchestration details.',
  },
  {
    id: 'appearance',
    Icon: Palette,
    zh: '外观与语言',
    en: 'Appearance & Language',
    descZh: '选择界面主题、显示语言以及当前项目译文操作。',
    descEn: 'Choose interface theme, display language, and project translation options.',
  },
  {
    id: 'archived',
    Icon: Archive,
    zh: '已归档项目',
    en: 'Archived',
    descZh: '恢复已归档项目，或彻底删除项目及其全部规则、试用库与运行产物。',
    descEn: 'Restore archived projects or permanently delete a project and all its artifacts.',
  },
]

const CAPABILITY_LABELS = [
  ['supportsSandbox', '沙箱', 'Sandbox'],
  ['canRunChecks', '检查', 'Checks'],
  ['canStreamThinking', '思维链', 'Thinking'],
  ['supportsInterrupt', '中断恢复', 'Interrupt'],
  ['canEditFiles', '文件编辑', 'File edit'],
]

function Switch({ checked, onChange, label, id, testId }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      className="sm-switch"
      aria-checked={!!checked}
      aria-label={label}
      data-testid={testId}
      onClick={() => onChange(!checked)}
    >
      <span className="sm-switch-thumb" aria-hidden="true" />
    </button>
  )
}

function modelStatusLabel(status, selected, t) {
  if (selected && (status === 'ready' || status === 'active')) return t('已激活', 'Active')
  if (status === 'active') return t('已激活', 'Active')
  if (status === 'ready') return t('已就绪', 'Ready')
  if (status === 'unconfigured') return t('未配置', 'Unconfigured')
  return t('待接入', 'Planned')
}

function harnessStatusLabel(status, t) {
  if (status === 'active') return t('已启用', 'Active')
  if (status === 'ready') return t('已就绪', 'Ready')
  return t('接口已预留 · 待实现', 'Reserved · Planned')
}

export function SettingsModal({
  open = true,
  initialSection = 'execution',
  settings,
  onChangeSettings,
  providers = FALLBACK_PROVIDERS,
  onSyncProviders,
  en,
  onChangeEn,
  developer,
  onChangeDeveloper,
  canTranslate = false,
  onTranslateProject,
  connection = 'ready',
  archivedProjects = [],
  onRestoreProject,
  onDeleteProject,
  onClose,
  t,
}) {
  const [section, setSection] = useState(
    SECTIONS.some((s) => s.id === initialSection) ? initialSection : 'execution',
  )
  const [confirmDeleteId, setConfirmDeleteId] = useState(null)
  const [busyId, setBusyId] = useState(null)
  const [syncingModels, setSyncingModels] = useState(false)
  const closeRef = useRef(null)

  useEffect(() => {
    if (SECTIONS.some((s) => s.id === initialSection)) setSection(initialSection)
    setConfirmDeleteId(null)
  }, [initialSection, open])

  useEffect(() => {
    if (!open) return
    const handleKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose?.()
      }
    }
    window.addEventListener('keydown', handleKey)
    closeRef.current?.focus?.()
    return () => window.removeEventListener('keydown', handleKey)
  }, [open, onClose])

  if (!open) return null

  const active = SECTIONS.find((s) => s.id === section) ?? SECTIONS[0]
  const patch = (fields) => onChangeSettings?.({ ...settings, ...fields })
  const workStyle = settings?.workStyle === 'engineering' ? 'engineering' : 'knowledge'
  const catalog = providers?.models?.length ? providers : FALLBACK_PROVIDERS
  const selectedModelId = settings?.selectedModelId || catalog.activeModelId || 'deepseek-flash'
  const selectedHarnessId = settings?.selectedHarnessId || catalog.activeHarnessId || 'deepseek-harness'

  const modelGroups = []
  const groupMap = new Map()
  for (const model of catalog.models) {
    const key = model.provider || 'Provider'
    let group = groupMap.get(key)
    if (!group) {
      group = { provider: key, host: model.baseUrlHost || '', models: [] }
      groupMap.set(key, group)
      modelGroups.push(group)
    }
    if (!group.host && model.baseUrlHost) group.host = model.baseUrlHost
    group.models.push(model)
  }

  return (
    <div
      className="sm-backdrop"
      data-testid="settings-modal"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose?.()
      }}
    >
      <div
        className="sm-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t('设置', 'Settings')}
      >
        <nav className="sm-nav" role="tablist" aria-label={t('设置分类', 'Settings categories')}>
          <div className="sm-nav-head">
            <h2>{t('设置', 'Settings')}</h2>
          </div>
          {SECTIONS.map(({ id, Icon, zh, en: enLabel }) => (
            <button
              key={id}
              type="button"
              role="tab"
              className="sm-nav-item"
              data-section={id}
              aria-selected={section === id}
              onClick={() => setSection(id)}
            >
              <Icon size={16} weight={section === id ? 'bold' : 'regular'} aria-hidden="true" />
              <span>{t(zh, enLabel)}</span>
              {id === 'archived' && archivedProjects.length > 0 && (
                <em className="sm-nav-badge">{archivedProjects.length}</em>
              )}
            </button>
          ))}
          <div className="sm-nav-foot">
            <span>{t('快捷键', 'Shortcut')}</span>
            <kbd>Ctrl + ,</kbd>
          </div>
        </nav>

        <div className="sm-main">
          <header className="sm-main-head">
            <div>
              <h3>{t(active.zh, active.en)}</h3>
              <p>{t(active.descZh, active.descEn)}</p>
            </div>
            <button
              ref={closeRef}
              type="button"
              className="icon sm-close"
              aria-label={t('关闭设置', 'Close settings')}
              onClick={onClose}
            >
              <X size={18} />
            </button>
          </header>

          <div className="sm-body" role="tabpanel" data-active-section={section}>
            {section === 'profile' && (
              <>
                <div className="sm-card">
                  <div className="sm-row">
                    <div className="sm-row-copy">
                      <strong>{t('当前用户角色', 'User role')}</strong>
                      <small>
                        {developer
                          ? t(
                              '开发者：可查看业务规则、可执行契约、动态工作流、核验日志与协作记录。',
                              'Developer: access rules, executable contracts, workflows, checks, and collaboration logs.',
                            )
                          : t(
                              '普通用户：聚焦自然对话、项目理解摘要与右侧交互试用原型。',
                              'User: focus on conversation, summary, and the interactive trial prototype.',
                            )}
                      </small>
                    </div>
                    <div className="sm-seg" role="group" aria-label={t('用户角色', 'User role')}>
                      <button
                        type="button"
                        data-role-choice="user"
                        aria-pressed={!developer}
                        onClick={() => {
                          if (developer && workStyle === 'engineering') patch({ workStyle: 'knowledge' })
                          onChangeDeveloper?.(false)
                        }}
                      >
                        <User size={13} aria-hidden="true" />
                        {t('普通用户', 'User')}
                      </button>
                      <button
                        type="button"
                        data-role-choice="developer"
                        aria-pressed={!!developer}
                        onClick={() => onChangeDeveloper?.(true)}
                      >
                        <Code size={13} aria-hidden="true" />
                        {t('开发者', 'Developer')}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="sm-section-label">{t('展示深度与工作模式', 'Work style & transparency')}</div>
                <div className="sm-style-grid" role="radiogroup" aria-label={t('工作模式', 'Work style')}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={workStyle === 'knowledge'}
                    className="sm-style-card"
                    data-testid="work-style-knowledge"
                    onClick={() => patch({ workStyle: 'knowledge' })}
                  >
                    <div className="sm-style-head">
                      <strong>{t('Knowledge Work（简洁结果）', 'Knowledge Work (Concise)')}</strong>
                      {workStyle === 'knowledge' && (
                        <span className="sm-active-check"><Check size={12} weight="bold" /></span>
                      )}
                    </div>
                    <small>
                      {t(
                        '默认推荐。隐藏思维链与内部推演细节，聚焦清晰对话与右侧可用原型。',
                        'Default. Hides reasoning chains to keep focus on conversation and prototype.',
                      )}
                    </small>
                  </button>

                  <button
                    type="button"
                    role="radio"
                    aria-checked={workStyle === 'engineering'}
                    className="sm-style-card"
                    data-testid="work-style-engineering"
                    onClick={() => patch({ workStyle: 'engineering' })}
                  >
                    <div className="sm-style-head">
                      <strong>{t('Software Engineering（透明过程）', 'Software Engineering (Transparent)')}</strong>
                      {workStyle === 'engineering' && (
                        <span className="sm-active-check"><Check size={12} weight="bold" /></span>
                      )}
                    </div>
                    <small>
                      {t(
                        '在对话中展示可折叠的「思考过程 / Thought」卡片、模型思维链与上下文细节。',
                        'Shows collapsible Thought cards, reasoning traces, and context details in chat.',
                      )}
                    </small>
                  </button>
                </div>

                <div className="sm-card">
                  <div className="sm-row">
                    <div className="sm-row-copy">
                      <strong>{t('在对话回复旁显示策略摘要', 'Show strategy summary in chat')}</strong>
                      <small>
                        {t(
                          '默认关闭。开启后在回复旁展示简短的协调者自主策略提示。',
                          'Off by default. Shows a brief autonomous strategy hint next to replies.',
                        )}
                      </small>
                    </div>
                    <Switch
                      checked={!!settings?.showStrategyHintInChat}
                      onChange={(next) => patch({ showStrategyHintInChat: next })}
                      label={t('在对话回复旁显示协调者自主策略摘要', 'Show strategy summary in chat')}
                      testId="setting-strategy-hint"
                    />
                  </div>

                  <div className="sm-row">
                    <div className="sm-row-copy">
                      <strong>{t('本地工作台状态', 'Local studio status')}</strong>
                      <small>
                        {t(
                          '项目理解与试用原型共用同一份本地工作版，切换角色不改变试用身份或权限。',
                          'The summary and prototype share one local working version; switching roles keeps trial identity and permissions.',
                        )}
                      </small>
                    </div>
                    <span className="sm-status-pill" data-connection={connection}>
                      <i aria-hidden="true" />
                      {connection === 'ready'
                        ? t('已连接工作台', 'Studio ready')
                        : connection === 'checking'
                          ? t('正在连接', 'Connecting')
                          : t('离线', 'Offline')}
                    </span>
                  </div>
                </div>
              </>
            )}

            {section === 'models' && (
              <>
                <div className="sm-section-bar">
                  <div className="sm-section-label">{t('模型与供应商', 'Models & Providers')}</div>
                  {onSyncProviders && (
                    <button
                      type="button"
                      className="sm-sync-btn"
                      data-testid="sync-providers-btn"
                      disabled={syncingModels || connection !== 'ready'}
                      onClick={async () => {
                        setSyncingModels(true)
                        try {
                          await onSyncProviders()
                        } finally {
                          setSyncingModels(false)
                        }
                      }}
                    >
                      <ArrowCounterClockwise size={12} aria-hidden="true" />
                      {syncingModels
                        ? t('正在同步…', 'Syncing…')
                        : t('同步官方档位', 'Sync from API')}
                    </button>
                  )}
                </div>
                <div className="sm-provider-groups" data-testid="settings-models-list">
                  {modelGroups.map((group) => (
                    <section key={group.provider} className="sm-provider-group" data-provider={group.provider}>
                      <header className="sm-provider-head">
                        <strong className="sm-provider-name">{group.provider}</strong>
                        {group.host && <span className="sm-provider-host">{group.host}</span>}
                      </header>
                      <ul className="sm-provider-models">
                        {group.models.map((model) => {
                          const selectable = isModelSelectable(model)
                          const selected = model.id === selectedModelId
                          const displayStatus = modelStatusLabel(model.status, selected, t)
                          const statusKey = selected && selectable ? 'active' : model.status
                          const effortLevels = model.effort?.supportedLevels || []
                          const defaultEffort = model.effort?.defaultLevel || ''
                          const hasVision = Array.isArray(model.inputModalities) && model.inputModalities.includes('image')
                          return (
                            <li
                              key={model.id}
                              className={`sm-model-row${selected ? ' is-selected' : ''}${!selectable ? ' is-disabled' : ''}`}
                              data-model-id={model.id}
                            >
                              <button
                                type="button"
                                className="sm-model-btn"
                                disabled={!selectable}
                                aria-pressed={selected}
                                onClick={() => selectable && patch({ selectedModelId: model.id })}
                              >
                                <div className="sm-model-main">
                                  <div className="sm-model-top">
                                    <strong>{en ? (model.labelEn || model.label) : model.label}</strong>
                                    {model.name && model.name !== model.label && (
                                      <span className="sm-adapter-version">{model.name}</span>
                                    )}
                                  </div>
                                  <div className="sm-model-meta">
                                    <span className="sm-meta-spec">
                                      {formatContextWindow(model.contextWindow)}
                                      {model.nativeContextWindow > model.contextWindow && (
                                        <em>{t(` · 原生 ${formatContextWindow(model.nativeContextWindow)}`, ` · native ${formatContextWindow(model.nativeContextWindow)}`)}</em>
                                      )}
                                    </span>
                                    {hasVision && <span className="sm-chip">Vision</span>}
                                    {effortLevels.length > 0 && (
                                      <span className="sm-effort-inline" data-testid={`model-effort-levels-${model.id}`}>
                                        <span className="sm-effort-caption">effort</span>
                                        {effortLevels.map((lvl) => {
                                          const isDef = lvl === defaultEffort
                                          return (
                                            <span key={lvl} className={`sm-effort-pill${isDef ? ' is-default' : ''}`}>
                                              {formatEffortLevel(lvl)}
                                              {isDef && <em>default</em>}
                                            </span>
                                          )
                                        })}
                                      </span>
                                    )}
                                    {!selectable && model.status === 'planned' && (
                                      <span className="sm-adapter-note">{t('接口已预留 · 待接入', 'Reserved · Coming soon')}</span>
                                    )}
                                    {!selectable && model.status === 'unconfigured' && (
                                      <span className="sm-adapter-note">{t('未检测到本机密钥', 'Local key not configured')}</span>
                                    )}
                                  </div>
                                </div>
                                <span className="sm-status-badge" data-status={statusKey}>
                                  {displayStatus}
                                </span>
                              </button>
                            </li>
                          )
                        })}
                      </ul>
                    </section>
                  ))}
                </div>

                <div className="sm-section-label">{t('Coding Harness 适配器（Execution Harnesses）', 'Execution Harnesses')}</div>
                <ul className="sm-adapter-list" data-testid="settings-harnesses-list">
                  {catalog.harnesses.map((harness) => {
                    const isSelected = harness.id === selectedHarnessId
                    const isUsable = harness.status === 'active' || harness.status === 'ready'
                    return (
                      <li
                        key={harness.id}
                        className={`sm-adapter-item is-harness${isSelected ? ' is-selected' : ''}${!isUsable ? ' is-disabled' : ''}`}
                        data-harness-id={harness.id}
                      >
                        <div className="sm-harness-row">
                          <div className="sm-adapter-main">
                            <div className="sm-adapter-title">
                              <Lightning size={14} weight={isUsable ? 'fill' : 'regular'} aria-hidden="true" />
                              <strong>{en ? (harness.labelEn || harness.label) : harness.label}</strong>
                            </div>
                            <small className="sm-harness-desc">
                              {en ? (harness.descriptionEn || harness.description) : harness.description}
                            </small>
                            <div className="sm-adapter-tags">
                              {CAPABILITY_LABELS.filter(([key]) => harness.capabilities?.[key]).map(([key, zh, enCap]) => (
                                <span key={key} className="sm-chip">{t(zh, enCap)}</span>
                              ))}
                            </div>
                          </div>
                          <span className="sm-status-badge" data-status={harness.status}>
                            {harnessStatusLabel(harness.status, t)}
                          </span>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </>
            )}

            {section === 'execution' && (
              <>
                <div className="sm-card">
                  <div className="sm-row">
                    <div className="sm-row-copy">
                      <strong>{t('复杂方案确认倒计时自动继续', 'Auto-continue approval countdown')}</strong>
                      <small>
                        {t(
                          '默认关闭。开启后，协调者生成复杂方案卡时会按下方秒数倒计时，可随时暂停或补充要求。',
                          'Off by default. When enabled, proposed execution plans count down before running and can be paused anytime.',
                        )}
                      </small>
                    </div>
                    <Switch
                      checked={!!settings?.planAutoContinue}
                      onChange={(next) => patch({ planAutoContinue: next })}
                      label={t('复杂方案确认倒计时自动继续', 'Auto-continue approval countdown')}
                      testId="setting-plan-auto-continue"
                    />
                  </div>

                  <div className="sm-row" data-disabled={!settings?.planAutoContinue || undefined}>
                    <div className="sm-row-copy">
                      <strong>{t('倒计时秒数', 'Countdown duration')}</strong>
                      <small>
                        {t(
                          '开启自动继续后生效，可选 5 秒、10 秒或 15 秒。',
                          'Applies when auto-continue is enabled.',
                        )}
                      </small>
                    </div>
                    <div
                      className="sm-seg"
                      role="group"
                      aria-label={t('倒计时秒数', 'Countdown duration')}
                    >
                      {COUNTDOWN_OPTIONS.map((sec) => (
                        <button
                          key={sec}
                          type="button"
                          data-countdown-sec={sec}
                          aria-pressed={(settings?.planCountdownSec || 5) === sec}
                          disabled={!settings?.planAutoContinue}
                          onClick={() => patch({ planCountdownSec: sec })}
                        >
                          {t(`${sec} 秒`, `${sec}s`)}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="sm-info-card" role="note">
                  <div className="sm-info-head">
                    <Sparkle size={14} weight="fill" aria-hidden="true" />
                    <span>{t('协调者自主编排说明', 'Autonomous coordination')}</span>
                  </div>
                  <p>
                    {t(
                      'AISEP 协调者会根据需求复杂度、歧义度与存量记录影响自主决定工作流形态，无需手动切换模式按钮或输入斜杠指令。',
                      'The AISEP coordinator chooses workflow shape automatically based on complexity, ambiguity, and existing-record impact — no manual mode toggles or slash commands needed.',
                    )}
                  </p>
                  <div className="sm-info-tags">
                    <span>{t('Grill-Me · 高歧义深度追问', 'Grill-Me · Deep clarification')}</span>
                    <span>{t('Plan · 高影响方案闸门', 'Plan · Approval gate')}</span>
                    <span>{t('Boost · 多视角核验自愈', 'Boost · Multi-round verification')}</span>
                  </div>
                </div>
              </>
            )}

            {section === 'appearance' && (
              <div className="sm-card">
                <div className="sm-row">
                  <div className="sm-row-copy">
                    <strong>{t('界面语言', 'Interface language')}</strong>
                    <small>
                      {t(
                        '切换界面显示语言，保留原话、业务值和输入草稿。',
                        'Switch UI language while preserving user text, business values, and drafts.',
                      )}
                    </small>
                  </div>
                  <div className="sm-seg" role="group" aria-label={t('界面语言', 'Interface language')}>
                    <button
                      type="button"
                      lang="zh-CN"
                      aria-pressed={!en}
                      onClick={() => onChangeEn?.(false)}
                    >
                      简体中文
                    </button>
                    <button
                      type="button"
                      lang="en"
                      aria-pressed={!!en}
                      onClick={() => onChangeEn?.(true)}
                    >
                      English
                    </button>
                  </div>
                </div>

                {canTranslate && (
                  <div className="sm-row">
                    <div className="sm-row-copy">
                      <strong>{t('项目译文', 'Project translations')}</strong>
                      <small>
                        {t(
                          '仅在缺词时补充当前项目的中文业务展示译文。',
                          'Fill missing Chinese display terms for the active project only when needed.',
                        )}
                      </small>
                    </div>
                    <button
                      type="button"
                      className="sm-action-btn"
                      onClick={() => {
                        onTranslateProject?.()
                        onClose?.()
                      }}
                    >
                      <Translate size={15} aria-hidden="true" />
                      {t('翻译此项目为中文', 'Translate project to Chinese')}
                    </button>
                  </div>
                )}

                <div className="sm-row">
                  <div className="sm-row-copy">
                    <strong>{t('外观主题', 'Appearance theme')}</strong>
                    <small>
                      {t(
                        '可跟随操作系统深浅色，或手动固定为浅色 / 深色。',
                        'Follow your system preference or lock light/dark appearance.',
                      )}
                    </small>
                  </div>
                  <div className="sm-seg" role="group" aria-label={t('外观主题', 'Appearance theme')}>
                    <button
                      type="button"
                      data-theme-choice="system"
                      aria-pressed={(settings?.theme || 'system') === 'system'}
                      onClick={() => patch({ theme: 'system' })}
                    >
                      <Desktop size={13} aria-hidden="true" />
                      {t('跟随系统', 'System')}
                    </button>
                    <button
                      type="button"
                      data-theme-choice="light"
                      aria-pressed={settings?.theme === 'light'}
                      onClick={() => patch({ theme: 'light' })}
                    >
                      <Sun size={13} aria-hidden="true" />
                      {t('浅色', 'Light')}
                    </button>
                    <button
                      type="button"
                      data-theme-choice="dark"
                      aria-pressed={settings?.theme === 'dark'}
                      onClick={() => patch({ theme: 'dark' })}
                    >
                      <Moon size={13} aria-hidden="true" />
                      {t('深色', 'Dark')}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {section === 'archived' && (
              <div className="sm-archived-wrap">
                {archivedProjects.length === 0 ? (
                  <div className="sm-archived-empty">
                    <Archive size={22} aria-hidden="true" />
                    <strong>{t('暂无已归档项目', 'No archived projects')}</strong>
                    <p>
                      {t(
                        '在左侧项目列表中点击项目的归档按钮，即可先收起到这里；需要时可随时恢复或彻底删除。',
                        'Archive any project from the left sidebar to keep it out of sight. Restore or permanently delete it here anytime.',
                      )}
                    </p>
                  </div>
                ) : (
                  <ul className="sm-archived-list">
                    {archivedProjects.map((item) => {
                      const isConfirming = confirmDeleteId === item.id
                      const isBusy = busyId === item.id
                      const archivedDate = item.archivedAt || item.updatedAt
                      const formatted = archivedDate && Number.isFinite(Date.parse(archivedDate))
                        ? new Intl.DateTimeFormat(t('zh-CN', 'en-US'), {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          }).format(Date.parse(archivedDate))
                        : ''
                      return (
                        <li key={item.id} className="sm-archived-item" data-testid={`archived-item-${item.id}`}>
                          <div className="sm-archived-main">
                            <div className="sm-archived-meta">
                              <strong>{item.title || item.id}</strong>
                              <small>
                                <code>{item.id}</code>
                                {formatted && <> · {t('归档于', 'Archived')} {formatted}</>}
                              </small>
                            </div>
                            {!isConfirming && (
                              <div className="sm-archived-actions">
                                <button
                                  type="button"
                                  className="sm-action-btn"
                                  disabled={isBusy}
                                  data-testid={`restore-project-${item.id}`}
                                  onClick={async () => {
                                    setBusyId(item.id)
                                    try { await onRestoreProject?.(item) }
                                    finally { setBusyId(null) }
                                  }}
                                >
                                  <ArrowCounterClockwise size={14} aria-hidden="true" />
                                  {t('恢复', 'Restore')}
                                </button>
                                <button
                                  type="button"
                                  className="sm-danger-btn"
                                  disabled={isBusy}
                                  data-testid={`delete-project-${item.id}`}
                                  onClick={() => setConfirmDeleteId(item.id)}
                                >
                                  <Trash size={14} aria-hidden="true" />
                                  {t('彻底删除', 'Delete')}
                                </button>
                              </div>
                            )}
                          </div>
                          {isConfirming && (
                            <div className="sm-confirm-bar" role="alert">
                              <div className="sm-confirm-copy">
                                <WarningCircle size={15} weight="fill" aria-hidden="true" />
                                <span>
                                  {t(
                                    '彻底删除将清空该项目的全部数据、试用库、业务契约与运行产物，且无法恢复。',
                                    'Permanent deletion removes all project data, trial DB, contracts, and run artifacts permanently.',
                                  )}
                                </span>
                              </div>
                              <div className="sm-confirm-actions">
                                <button
                                  type="button"
                                  className="sm-action-btn"
                                  disabled={isBusy}
                                  onClick={() => setConfirmDeleteId(null)}
                                >
                                  {t('取消', 'Cancel')}
                                </button>
                                <button
                                  type="button"
                                  className="sm-danger-solid"
                                  disabled={isBusy}
                                  data-testid={`confirm-delete-project-${item.id}`}
                                  onClick={async () => {
                                    setBusyId(item.id)
                                    try {
                                      await onDeleteProject?.(item)
                                      setConfirmDeleteId(null)
                                    } finally {
                                      setBusyId(null)
                                    }
                                  }}
                                >
                                  {t('确认彻底删除', 'Delete permanently')}
                                </button>
                              </div>
                            </div>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
