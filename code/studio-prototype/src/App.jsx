import React, { useState, useEffect, useRef } from 'react'
import {
  SidebarSimple,
  CaretLeft,
  CaretRight,
  Plus,
  MagnifyingGlass,
  GlobeSimple,
  CaretUpDown,
  Check,
  DotsThree,
  PencilSimple,
  Translate,
  Cube,
  GearSix,
  User,
  Code,
} from '@phosphor-icons/react'
import { tr, projectTitle, initialWorkspace } from './studio-helpers.mjs'
import { Brand, IconButton, Modal, Feedback } from './ui.jsx'
import { KernelWorkspace, Perspective } from './KernelWorkspace.jsx'
import { SettingsModal } from './SettingsModal.jsx'
import { applyTheme, loadSettings, saveSettings } from './studio-settings.mjs'
import { FALLBACK_PROVIDERS, normalizeProviderCatalog } from './provider-catalog.mjs'
import { usePopup } from './TrialToolbar.jsx'
import { projectListings, ProjectSearchResults, RecentProjects } from './ProjectDirectory.jsx'
import {
  api,
  archiveRemote,
  deleteRemote,
  isUntouchedDraft,
  kernelProject,
  root,
  mergeProjects,
  readShortProjectOpenings,
  mergeProjectOpenings,
  issue,
} from './kernel-client.mjs'
import { isQaSearch, readProjectLink, readViewLink, withoutProjectParam } from './project-link.mjs'

const requestedProjectLink = readProjectLink(location.search)
// A trial window has its own Studio shell state; it still reads the same project
// and uses the same server-side Kernel trial data as the originating tab.
const trialWindow = new URLSearchParams(location.search).get('trialWindow') === '1' && !!requestedProjectLink.id
const storageKey = 'aisep.studio.design.4' + (isQaSearch(location.search) ? '.qa' : '')
const stateStorage = trialWindow ? sessionStorage : localStorage
const requestedView = readViewLink(location.search)

const load = () => {
  try {
    const raw = stateStorage.getItem(storageKey)
    const parsed = raw ? JSON.parse(raw) : null
    if (!parsed || !Array.isArray(parsed.projects)) return initialWorkspace()
    // Prune any legacy static-demo entries from old browser storage.
    const projects = parsed.projects.filter((item) => item && item.backend === 'kernel')
    const state = {
      en: !!parsed.en,
      developer: !!parsed.developer,
      collapsed: !!parsed.collapsed,
      width: typeof parsed.width === 'number' ? parsed.width : null,
      kernelWorkspace: true,
      current: parsed.current,
      projects: projects.length ? projects : [{ ...kernelProject(), welcome: true }],
    }
    if (!state.projects.some((item) => item.id === state.current)) {
      state.current = state.projects[0].id
    }
    return state
  } catch {
    return initialWorkspace()
  }
}

function useWorkspacePopup(name, menu, setMenu) {
  const trigger = useRef()
  const setOpen = React.useCallback((open) => {
    setMenu((current) => (open ? name : current === name ? '' : current))
  }, [name, setMenu])
  return usePopup(trigger, menu === name, setOpen)
}

export function App() {
  const [state, setState] = useState(load),
    [menu, menuSet] = useState(''),
    [modal, setModal] = useState(''),
    [query, setQuery] = useState(''),
    [expanded, expand] = useState(trialWindow),
    [toast, setToast] = useState(''),
    [renamed, setRenamed] = useState(''),
    [openingView, setOpeningView] = useState(!!requestedView),
    [canTranslate, setCanTranslate] = useState(false),
    [settings, setSettings] = useState(loadSettings),
    [settingsOpen, setSettingsOpen] = useState(false),
    [settingsSection, setSettingsSection] = useState('profile'),
    [providers, setProviders] = useState(FALLBACK_PROVIDERS)
  const inputRef = useRef(),
    timer = useRef(),
    persistTimer = useRef(),
    latestState = useRef(state),
    actions = useRef(),
    sidebar = useRef(),
    resultsRef = useRef(),
    linkCanceled = useRef(false)
  latestState.current = state
  const localeMenu = useWorkspacePopup('locale', menu, menuSet)
  const { en, projects, current, collapsed, width } = state,
    t = tr(en),
    p = projects.find((j) => j.id === current) || projects[0],
    initialView = openingView && p.remoteId === requestedView?.projectId ? requestedView.view : undefined,
    developer = !!state.developer || !!initialView

  function update(fields) {
    setState((s) => ({ ...s, ...fields }))
  }
  const updateSettings = React.useCallback((next) => {
    setSettings(saveSettings(next))
  }, [])
  const openSettings = React.useCallback((section = 'profile') => {
    menuSet('')
    setModal('')
    setSettingsSection(section)
    setSettingsOpen(true)
  }, [])
  const syncProviders = React.useCallback(async () => {
    try {
      const payload = await api('/api/providers/sync', { method: 'POST', body: {} })
      setProviders(normalizeProviderCatalog(payload))
      notify(t('已从官方接口同步模型能力与思考档位', 'Synced model capabilities & effort levels from official API'))
      return payload
    } catch (error) {
      notify(t('同步官方模型能力失败，已保留本地清单', 'Failed to sync official model capabilities; kept local manifest'))
      return null
    }
  }, [t])
  useEffect(() => {
    applyTheme(settings.theme)
  }, [settings.theme])
  useEffect(() => {
    if (location.protocol === 'file:') return
    const controller = new AbortController()
    api('/api/providers', { signal: controller.signal })
      .then((payload) => {
        if (!controller.signal.aborted) setProviders(normalizeProviderCatalog(payload))
      })
      .catch(() => {
        // Keep safe offline fallback catalog when /api/providers is unavailable.
      })
    return () => controller.abort()
  }, [])
  const patch = React.useCallback((id, fields) => {
    setState((s) => ({
      ...s,
      projects: s.projects.map((x) =>
        x.id !== id ? x : typeof fields === 'function' ? fields(x) : { ...x, ...fields },
      ),
    }))
  }, [])
  const [connection, connect] = useState(location.protocol === 'file:' ? 'offline' : 'checking')
  const [archivedProjects, setArchivedProjects] = useState([])

  const syncProjects = React.useCallback((signal, { allowLink = false } = {}) => {
    if (location.protocol === 'file:') return Promise.resolve()
    return api(root, { signal })
      .then(({ projects: remote, archivedProjects: archived }) => {
        if (signal?.aborted) return
        if (Array.isArray(archived)) setArchivedProjects(archived)
        const projectId =
          allowLink && requestedProjectLink.present && !linkCanceled.current
            ? requestedProjectLink.id
            : undefined
        const found =
          allowLink &&
          requestedProjectLink.present &&
          Array.isArray(remote) &&
          remote.some(
            (row) => row?.id === requestedProjectLink.id && row.trialBackend === 'kernel',
          )
        setState((s) => mergeProjects(s, remote, { ...(allowLink ? { projectId } : { projectId: null }) }))
        readShortProjectOpenings(remote, signal).then((openings) => {
          if (!signal?.aborted && openings.length) setState((s) => mergeProjectOpenings(s, openings))
        })
        if (allowLink && requestedProjectLink.present && !linkCanceled.current && !found) {
          setOpeningView(false)
          notify(
            t(
              '未找到链接中的项目，未切换项目。',
              'The linked project was not found. No project was switched.',
            ),
          )
        }
        connect('ready')
      })
      .catch(() => {
        if (!signal?.aborted && allowLink) connect('offline')
      })
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    syncProjects(controller.signal, { allowLink: true })
    return () => controller.abort()
  }, [syncProjects])

  useEffect(() => {
    if (!settingsOpen || connection !== 'ready') return
    const controller = new AbortController()
    syncProjects(controller.signal, { allowLink: false })
    return () => controller.abort()
  }, [settingsOpen, connection, syncProjects])

  function notify(msg) {
    clearTimeout(timer.current)
    setToast(msg)
    timer.current = setTimeout(() => setToast(''), 2700)
  }
  function close() {
    setModal('')
    setQuery('')
    menuSet('')
  }
  function dialog(id) {
    setToast('')
    close()
    setModal(id)
    setRenamed(projectTitle(p, t))
  }
  function cancelProjectLink() {
    if (!requestedProjectLink.present || linkCanceled.current) return
    linkCanceled.current = true
    setOpeningView(false)
    window.history.replaceState(null, '', withoutProjectParam(window.location.href))
  }
  function select(project) {
    cancelProjectLink()
    close()
    expand(false)
    setToast('')
    setState((s) => {
      const nextProjects = s.projects.filter(
        (item) => item.id === project.id || !isUntouchedDraft(item),
      )
      return {
        ...s,
        current: project.id,
        projects: nextProjects.some((item) => item.id === project.id)
          ? nextProjects
          : [project, ...nextProjects],
      }
    })
    setTimeout(() => {
      inputRef.current?.focus()
    }, 0)
  }
  function start(text = '') {
    const existing = !text && projects.find((x) => x.backend === 'kernel' && isUntouchedDraft(x))
    const item = existing || kernelProject(text)
    if (!existing) setState((s) => ({ ...s, projects: [item, ...s.projects] }))
    select(item)
  }
  function add() {
    start()
  }
  async function archiveProject(target) {
    if (!target || target.inFlight) return
    const name = projectTitle(target, t)
    if (!target.remoteId) {
      setState((s) => {
        const remaining = s.projects.filter((item) => item.id !== target.id)
        const nextList = remaining.length ? remaining : [kernelProject()]
        const nextCurrent = s.current === target.id ? nextList[0].id : s.current
        return { ...s, projects: nextList, current: nextCurrent }
      })
      notify(t('已移除未保存的新项目草稿', 'Discarded unsaved project draft'))
      return
    }
    try {
      const { project: archived } = await archiveRemote(target.remoteId, true)
      cancelProjectLink()
      setState((s) => {
        const remaining = s.projects.filter((item) => item.id !== target.id && item.remoteId !== target.remoteId)
        const nextList = remaining.length ? remaining : [kernelProject()]
        const nextCurrent = s.current === target.id ? nextList[0].id : s.current
        return { ...s, projects: nextList, current: nextCurrent }
      })
      setArchivedProjects((prev) => [
        archived || {
          id: target.remoteId,
          title: target.title || name,
          updatedAt: new Date().toISOString(),
          archived: true,
          archivedAt: new Date().toISOString(),
          trialBackend: 'kernel',
        },
        ...prev.filter((item) => item.id !== target.remoteId),
      ])
      notify(t(`已归档「${name}」，可在设置中恢复或彻底删除`, `Archived "${name}". Manage it in Settings.`))
    } catch (error) {
      notify(issue(error.code, t))
    }
  }
  async function restoreProject(archivedItem) {
    if (!archivedItem?.id) return
    try {
      const { project: restored } = await archiveRemote(archivedItem.id, false)
      setArchivedProjects((prev) => prev.filter((item) => item.id !== archivedItem.id))
      const entry = {
        ...kernelProject(),
        id: restored?.id || archivedItem.id,
        remoteId: restored?.id || archivedItem.id,
        title: restored?.title || archivedItem.title,
        updatedAt: restored?.updatedAt || new Date().toISOString(),
      }
      setState((s) => {
        const cleaned = s.projects.filter(
          (item) => item.remoteId !== entry.remoteId && !isUntouchedDraft(item),
        )
        return {
          ...s,
          projects: [entry, ...cleaned],
          current: entry.id,
        }
      })
      notify(t(`已恢复项目「${entry.title || entry.id}」`, `Restored "${entry.title || entry.id}"`))
    } catch (error) {
      notify(issue(error.code, t))
    }
  }
  async function permanentlyDeleteProject(archivedItem) {
    if (!archivedItem?.id) return
    try {
      await deleteRemote(archivedItem.id)
      setArchivedProjects((prev) => prev.filter((item) => item.id !== archivedItem.id))
      setState((s) => {
        const remaining = s.projects.filter(
          (item) => item.id !== archivedItem.id && item.remoteId !== archivedItem.id,
        )
        const nextList = remaining.length ? remaining : [kernelProject()]
        const nextCurrent = nextList.some((item) => item.id === s.current) ? s.current : nextList[0].id
        return { ...s, projects: nextList, current: nextCurrent }
      })
      notify(
        t(
          `已彻底删除「${archivedItem.title || archivedItem.id}」及全部关联数据`,
          `Permanently deleted "${archivedItem.title || archivedItem.id}" and all artifacts`,
        ),
      )
    } catch (error) {
      notify(issue(error.code, t))
    }
  }
  async function translateProject() {
    const active = actions.current
    if (!active?.canTranslate) return
    try {
      const result = await active.translate()
      if (!result || active.project !== actions.current?.project) return
      update({ en: false })
      notify(result.added
        ? t('已补充项目译文', 'Project translations added')
        : t('已使用现有中文译词', 'Using existing Chinese translations'))
    } catch (error) {
      notify(issue(error.code || 'TRANSLATION_FAILED', t))
    }
  }
  function choose(dev) {
    setOpeningView(false)
    update({ developer: dev })
    menuSet('')
  }
  function changeWidth(px) {
    update({
      width: Math.max(
        310,
        Math.min(window.innerWidth - (sidebar.current?.offsetWidth || 0) - 480, px),
      ),
    })
  }

  const lastStructuralRef = useRef('')
  const lastSavedRef = useRef('')
  const pendingPersistRef = useRef(false)

  // Persist immediately on structural/lifecycle changes; debounce pure draft typing.
  useEffect(() => {
    document.documentElement.lang = en ? 'en' : 'zh-CN'
    document.title = `${projectTitle(p, t)} · AISEP`
    const serialized = JSON.stringify(state)
    const structural = JSON.stringify({
      en: state.en,
      developer: state.developer,
      collapsed: state.collapsed,
      width: state.width,
      current: state.current,
      projects: state.projects.map((item) => [
        item.id, item.remoteId, item.title, item.inFlight?.requestId, item.error,
        item.failed?.requestId, item.sync, item.previewing, item.updatedAt,
      ]),
    })
    const write = () => {
      pendingPersistRef.current = false
      lastSavedRef.current = serialized
      try {
        stateStorage.setItem(storageKey, serialized)
      } catch {
        notify(t('存储空间不足，当前更改只保留到关闭页面。', 'Storage full. Changes are temporary.'))
      }
    }
    clearTimeout(persistTimer.current)
    if (structural !== lastStructuralRef.current) {
      lastStructuralRef.current = structural
      write()
    } else if (serialized !== lastSavedRef.current) {
      pendingPersistRef.current = true
      persistTimer.current = setTimeout(write, 250)
    }
  }, [state])

  useEffect(() => {
    const flush = () => {
      clearTimeout(persistTimer.current)
      if (!pendingPersistRef.current) return
      pendingPersistRef.current = false
      try {
        stateStorage.setItem(storageKey, JSON.stringify(latestState.current))
      } catch {
        // Ignore storage quota errors during page teardown.
      }
    }
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [])

  useEffect(() => {
    const handle = (e) => {
      if (e.key === 'Escape' && !modal && !settingsOpen) {
        menuSet('')
        expand(false)
      }
      if ((e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault()
        if (settingsOpen) setSettingsOpen(false)
        else openSettings('profile')
      }
    }
    const outside = (e) => {
      if (!e.target.closest('.pop')) menuSet('')
    }
    window.addEventListener('keydown', handle)
    document.addEventListener('pointerdown', outside)
    return () => {
      window.removeEventListener('keydown', handle)
      document.removeEventListener('pointerdown', outside)
    }
  }, [modal, settingsOpen, openSettings, p.id, en])

  const directory = projectListings(projects, t)
  const searchText = query.trim().toLowerCase()
  const searchResults = directory.filter(({ name, project }) =>
    name.toLowerCase().includes(searchText) || project.remoteId?.includes(searchText),
  )
  const currentTitle = projectTitle(p, t)

  const toggleProjectSidebar = React.useCallback(() => {
    setState((s) => ({ ...s, collapsed: !s.collapsed }))
  }, [])

  const header = (
    <header className="bar chat-bar">
      <IconButton
        className="open-sidebar"
        label={collapsed ? t('展开项目栏', 'Expand project sidebar') : t('收起项目栏', 'Collapse project sidebar')}
        as={SidebarSimple}
        onClick={toggleProjectSidebar}
      />
      <button
        className="title-btn"
        title={`${currentTitle} · ${t('重命名项目', 'Rename project')}`}
        onClick={() => dialog('rename')}
      >
        <strong>{currentTitle}</strong>
        <PencilSimple size={15} />
      </button>
      <div className="compact-only">
        <IconButton label={t('新建项目', 'New project')} as={Plus} onClick={add} />
      </div>
    </header>
  )
  const split = (
    <>
      <div className="k-compact-perspective">
        <Perspective {...{ developer, t, choose }} />
      </div>
      <div
        className="split"
        role="separator"
        title={t('拖动调整宽度，双击恢复', 'Drag to resize, double click to reset')}
        tabIndex="0"
        aria-label={t('调整对话宽度', 'Resize chat')}
        aria-orientation="vertical"
        onDoubleClick={() => update({ width: null })}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            changeWidth(e.clientX - sidebar.current.offsetWidth)
        }}
        onKeyDown={(e) => {
          if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
            e.preventDefault()
            changeWidth(
              e.currentTarget.parentElement.offsetWidth + (e.key === 'ArrowLeft' ? -20 : 20),
            )
          }
          if (e.key === 'Enter') update({ width: null })
        }}
      />
    </>
  )

  return (
    <div
      className={`shell ${collapsed ? 'collapsed' : ''} ${expanded ? 'expanded' : ''}`}
      style={width ? { '--chat': width + 'px' } : {}}
    >
      <aside className={`sidebar ${collapsed ? 'is-rail' : ''}`} ref={sidebar} aria-label={t('项目导航栏', 'Project sidebar')}>
        <header>
          <button
            type="button"
            className="wordmark"
            title={collapsed ? t('展开项目栏', 'Expand sidebar') : 'AISEP'}
            onClick={collapsed ? toggleProjectSidebar : undefined}
          >
            <Brand size={26} />
            <strong>AISEP</strong>
          </button>
          {!collapsed && (
            <IconButton
              as={CaretLeft}
              size={16}
              label={t('收起项目栏', 'Collapse sidebar')}
              onClick={toggleProjectSidebar}
            />
          )}
        </header>
        <nav className="actions">
          <button
            type="button"
            className="new"
            title={t('新建项目', 'New project')}
            aria-label={t('新建项目', 'New project')}
            onClick={add}
          >
            <Plus size={17} weight="bold" />
            <span>{t('新建项目', 'New project')}</span>
          </button>
        </nav>
        {!collapsed && <div className="group-title">{t('最近项目', 'Recent projects')}</div>}
        <RecentProjects entries={directory} current={p.id} collapsed={collapsed} onArchive={archiveProject} {...{ select, t }} />
        <div className="side-bottom">
          <button
            type="button"
            className="side-profile-pill"
            data-testid="open-profile-settings"
            data-role={developer ? 'developer' : 'user'}
            title={developer
              ? t('当前为开发者版 · 点击切换用户版或调整工作模式', 'Developer mode · Click to switch to User mode or adjust settings')
              : t('当前为用户版 · 点击切换开发者版或调整工作模式', 'User mode · Click to switch to Developer mode or adjust work style')}
            onClick={() => openSettings('profile')}
          >
            <span className="side-profile-avatar" aria-hidden="true">
              {developer ? <Code size={13} weight="bold" /> : <User size={13} weight="fill" />}
            </span>
            <span className="side-profile-label">
              {developer
                ? t('开发者', 'Developer')
                : settings.workStyle === 'engineering'
                  ? t('用户 · 透明', 'User · Transparent')
                  : t('用户 · 简洁', 'User · Concise')}
            </span>
            <CaretUpDown size={12} className="side-profile-caret" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="settings-trigger"
            data-testid="open-settings"
            title={t('设置 (Ctrl+,)', 'Settings (Ctrl+,)')}
            aria-label={t('设置', 'Settings')}
            onClick={() => openSettings('profile')}
          >
            <GearSix size={17} />
          </button>
        </div>
        <button
          type="button"
          className="sider-trigger"
          data-testid="sider-collapse-trigger"
          title={collapsed ? t('展开项目栏', 'Expand sidebar') : t('收起项目栏', 'Collapse sidebar')}
          aria-label={collapsed ? t('展开项目栏', 'Expand sidebar') : t('收起项目栏', 'Collapse sidebar')}
          onClick={toggleProjectSidebar}
        >
          {collapsed ? <CaretRight size={14} weight="bold" /> : <CaretLeft size={14} weight="bold" />}
          {!collapsed && <span>{t('收起侧栏', 'Collapse')}</span>}
        </button>
      </aside>
      <KernelWorkspace
        key={p.id}
        {...{
          p,
          patch,
          developer,
          initialView,
          initialRunId: initialView === 'collaboration' ? requestedView.runId : undefined,
          initialRequestId: initialView === 'collaboration' ? requestedView.requestId : undefined,
          t,
          en,
          header,
          split,
          expanded,
          expand,
          inputRef,
          notify,
          actions,
          onCanTranslate: setCanTranslate,
          settings,
          onChangeSettings: updateSettings,
          providers,
          onOpenSettings: openSettings,
        }}
      />
      {settingsOpen && (
        <SettingsModal
          open={settingsOpen}
          initialSection={settingsSection}
          settings={settings}
          onChangeSettings={updateSettings}
          providers={providers}
          onSyncProviders={syncProviders}
          en={en}
          onChangeEn={(nextEn) => update({ en: nextEn })}
          developer={developer}
          onChangeDeveloper={(nextDev) => choose(nextDev)}
          canTranslate={canTranslate}
          onTranslateProject={translateProject}
          connection={connection}
          archivedProjects={archivedProjects}
          onRestoreProject={restoreProject}
          onDeleteProject={permanentlyDeleteProject}
          onClose={() => setSettingsOpen(false)}
          t={t}
        />
      )}
      {toast && <Feedback>{toast}</Feedback>}
      {modal === 'search' && (
        <Modal title={t('搜索项目', 'Search projects')} close={close} t={t}>
          <input
            type="search"
            autoFocus
            aria-label={t('项目名称或编号', 'Project name or ID')}
            placeholder={t('输入项目名称或编号…', 'Project name or ID…')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || !['Enter', 'ArrowDown'].includes(e.key)) return
              if (!searchResults.length) return
              e.preventDefault()
              if (e.key === 'Enter' && searchResults.length === 1) select(searchResults[0].project)
              else resultsRef.current?.querySelector('button')?.focus()
            }}
          />
          <ProjectSearchResults entries={searchResults} current={p.id} {...{ select, t, resultsRef }} />
          <footer>
            <button
              className="quiet"
              onClick={() => {
                update({ en: !en })
                close()
              }}
            >
              <GlobeSimple size={16} />
              {en ? '简体中文' : 'English'}
            </button>
            <button className="outline" onClick={add}>
              <Plus size={16} />
              {t('新建项目', 'New project')}
            </button>
          </footer>
        </Modal>
      )}
      {modal === 'rename' && (
        <Modal title={t('重命名项目', 'Rename project')} t={t} close={close}>
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              if (renamed.trim()) {
                try {
                  const name = renamed.trim()
                  if (p.remoteId) {
                    const { project } = await api(`${root}/${p.remoteId}/title`, {
                      method: 'PUT',
                      body: { title: name },
                    })
                    patch(p.id, {
                      title: project.title,
                      titleSource: project.titleSource || 'user',
                      updatedAt: project.updatedAt,
                    })
                  } else patch(p.id, { title: name, titleSource: 'user' })
                } catch (error) {
                  notify(issue(error.code, t))
                  return
                }
                close()
              }
            }}
          >
            <input
              autoFocus
              value={renamed}
              maxLength={32}
              onChange={(e) => setRenamed(e.target.value)}
            />
            <footer>
              {p.remoteId && p.titleSource === 'user' && (
                <button
                  type="button"
                  className="quiet"
                  style={{ marginRight: 'auto' }}
                  onClick={async () => {
                    try {
                      const { project } = await api(`${root}/${p.remoteId}/title`, {
                        method: 'PUT',
                        body: { autoTitle: true },
                      })
                      patch(p.id, {
                        title: project.title,
                        titleSource: project.titleSource || 'ai',
                        updatedAt: project.updatedAt,
                      })
                      notify(t('已恢复 AI 按对话自动总结标题', 'Resumed AI auto-summarized titles'))
                      close()
                    } catch (error) {
                      notify(issue(error.code, t))
                    }
                  }}
                >
                  {t('恢复 AI 自动命名', 'Resume AI auto-title')}
                </button>
              )}
              <button type="button" className="outline" onClick={close}>
                {t('取消', 'Cancel')}
              </button>
              <button className="primary" disabled={!renamed.trim()}>
                {t('保存', 'Save')}
              </button>
            </footer>
          </form>
        </Modal>
      )}
      {modal === 'info' && (
        <Modal title={t('关于此工作区', 'About this workspace')} close={close} t={t}>
          <p>
            {t(
              '项目理解和试用原型共用同一份工作版。切换到开发者版，可以查看规则、模块关系图、检查结果与运行记录。',
              'The business summary and trial prototype share one working version. Switch to Developer view for rules, module graphs, checks, and run records.',
            )}
          </p>
          <p>
            {t(
              '切换视图不会改变试用身份或权限。',
              'Changing views preserves your trial identity and permissions.',
            )}
          </p>
          <footer>
            <button className="primary" onClick={close}>
              {t('知道了', 'Got it')}
            </button>
          </footer>
        </Modal>
      )}
    </div>
  )
}
