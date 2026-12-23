import React, { useState, useEffect, useRef } from 'react'
import {
  SidebarSimple,
  Plus,
  MagnifyingGlass,
  GlobeSimple,
  ClockCounterClockwise,
  CaretDown,
  CaretUpDown,
  Check,
  DotsThree,
  ArrowRight,
  ArrowsOutSimple,
  ArrowsInSimple,
  ArrowCounterClockwise,
  Monitor,
  Code,
  ArrowLeft,
  PencilSimple,
  Info,
  CursorClick,
  Translate,
  AppWindow,
  Cube,
} from '@phosphor-icons/react'
import { tr, initial, create, title, role, actors, names, differences } from './model.mjs'
import { Brand, IconButton, Modal, Feedback, Field, Choice } from './ui.jsx'
import { Conversation, Summary, startPreview, resolvePreview } from './Conversation.jsx'
import { recordRead, observedPost } from './observations.mjs'
import { Music, Board, Price } from './Products.jsx'
import { useReleases, linkedProject } from './useReleases.js'
import { GenerationPanel, GenerationDialog, ReleaseAction } from './Generation.jsx'
import { KernelWorkspace, Perspective, SampleDetails } from './KernelWorkspace.jsx'
import { usePopup } from './TrialToolbar.jsx'
import { projectListings, ProjectSearchResults, RecentProjects } from './ProjectDirectory.jsx'
import { api, kernelProject, root, mergeProjects, issue } from './kernel-client.mjs'
import { isQaSearch, readCollaborationLink, readProjectLink, withoutProjectParam } from './project-link.mjs'
const storageKey = 'aisep.studio.design.4' + (isQaSearch(location.search) ? '.qa' : '')
const requestedProjectLink = readProjectLink(location.search)
const requestedCollaboration = readCollaborationLink(location.search)
const load = () => {
  try {
    const state = JSON.parse(localStorage.getItem(storageKey)) || initial()
    if (!state.kernelWorkspace && location.protocol !== 'file:') {
      const blank = { ...kernelProject(), welcome: true }
      state.kernelWorkspace = true
      state.projects.unshift(blank)
      if (!localStorage.getItem(storageKey)) state.current = blank.id
    }
    const linked = linkedProject(state.projects)
    return linked ? { ...state, current: linked.id } : state
  } catch {
    return initial()
  }
}
function Edit({ p, t, close, save }) {
  const [form, set] = useState(p.rules)
  const diff = differences(p.kind, p.rules, form, t)
  const fields = {
    music: [
      ['daily', t('每天最多可约', 'Bookings per day'), t('次', ''), 1, 14],
      ['hours', t('每次最长', 'Duration per booking'), t('小时', 'h'), 1, 14],
    ],
    board: [['review', t('留言公开方式', 'Visibility')]],
    price: [['rate', t('默认优惠', 'Discount'), '%', 0, 100]],
  }[p.kind]
  function preview() {
    const text = diff.map(([label, b, a]) => `${label} ${b} → ${a}`).join('，')
    save(startPreview(p, form, text, undefined, true))
    close()
  }
  return (
    <Modal t={t} title={t('修改规则', 'Edit rules')} close={close}>
      <div className="edit-fields">
        {fields.map(([key, label, unit, min, max]) => (
          <Field label={label} key={key}>
            <Choice
              value={String(form[key])}
              onChange={(e) =>
                set({
                  ...form,
                  [key]:
                    key === 'review'
                      ? e.target.value === 'students'
                        ? 'students'
                        : e.target.value === 'true'
                      : +e.target.value,
                })
              }
            >
              {key === 'review' ? (
                <>
                  <option value="true">{t('老师审核后全班可见', 'After teacher approval')}</option>
                  <option value="students">
                    {t('只审核学生的新留言', 'Review student posts only')}
                  </option>
                  <option value="false">{t('发布后立即可见', 'Immediately')}</option>
                </>
              ) : (
                Array.from({ length: max - min + 1 }, (_, i) => i + min).map((i) => (
                  <option key={i} value={i}>
                    {i} {unit}
                  </option>
                ))
              )}
            </Choice>
          </Field>
        ))}
      </div>
      <footer>
        <button className="outline" onClick={close}>
          {t('取消', 'Cancel')}
        </button>
        <button className="primary" disabled={!diff.length} onClick={preview}>
          {t('预览改动', 'Preview changes')}
          <ArrowRight size={16} />
        </button>
      </footer>
    </Modal>
  )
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
    [expanded, expand] = useState(false),
    [picking, pick] = useState(false),
    [toast, setToast] = useState(''),
    [renamed, setRenamed] = useState(''),
    [openingCollaboration, setOpeningCollaboration] = useState(!!requestedCollaboration)
  const inputRef = useRef(),
    timer = useRef(),
    stage = useRef(),
    located = useRef(),
    target = useRef(),
    actions = useRef(),
    sidebar = useRef(),
    resultsRef = useRef(),
    linkCanceled = useRef(false)
  const roleMenu = useWorkspacePopup('role', menu, menuSet)
  const localeMenu = useWorkspacePopup('locale', menu, menuSet)
  const { en, projects, current, collapsed, width } = state,
    t = tr(en),
    p = projects.find((j) => j.id === current) || projects[0],
    live = p.backend === 'kernel',
    initialView = openingCollaboration && live && p.remoteId === requestedCollaboration?.projectId ? 'collaboration' : undefined,
    developer = !!state.developer || !!initialView,
    k = p.kind,
    mode = p.preview ? 'preview' : '',
    Product = { music: Music, board: Board, price: Price }[k]
  const [observations, setObservations] = useState(null)
  const onBoardRead = React.useCallback((project, ids, unfiltered) => {
    setObservations((previous) => recordRead(previous, project, ids, unfiltered))
  }, [])
  const release = useReleases(p, en)
  const delivery = release.open && !picking
  function update(fields) {
    setState((s) => ({ ...s, ...fields }))
  }
  const patch = React.useCallback((id, fields) => {
    setState((s) => ({
      ...s,
      projects: s.projects.map((x) =>
        x.id !== id ? x : typeof fields === 'function' ? fields(x) : { ...x, ...fields },
      ),
    }))
  }, [])
  const [connection, connect] = useState(location.protocol === 'file:' ? 'offline' : 'checking')
  useEffect(() => {
    if (location.protocol === 'file:') return
    const controller = new AbortController()
    api(root, { signal: controller.signal })
      .then(({ projects }) => {
        if (controller.signal.aborted) return
        const projectId =
          requestedProjectLink.present && !linkCanceled.current
            ? requestedProjectLink.id
            : undefined
        const found =
          requestedProjectLink.present &&
          Array.isArray(projects) &&
          projects.some(
            (row) => row?.id === requestedProjectLink.id && row.trialBackend === 'kernel',
          )
        setState((s) => mergeProjects(s, projects, { projectId }))
        if (requestedProjectLink.present && !linkCanceled.current && !found) {
          setOpeningCollaboration(false)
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
        if (!controller.signal.aborted) connect('offline')
      })
    return () => controller.abort()
  }, [])
  useEffect(() => {
    if (modal !== 'search' || connection !== 'ready') return
    const controller = new AbortController()
    api(root, { signal: controller.signal }).then(({ projects }) => {
      if (!controller.signal.aborted) setState((s) => mergeProjects(s, projects, { projectId: null }))
    }).catch(() => {})
    return () => controller.abort()
  }, [modal, connection])
  function save(next) {
    setState((s) => ({ ...s, projects: s.projects.map((x) => (x.id === next.id ? next : x)) }))
  }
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
  function toggleMenu(id) {
    menuSet(menu === id ? '' : id)
  }
  function dialog(id) {
    setToast('')
    close()
    setModal(id)
    setRenamed(title(p, t))
    pick(false)
  }
  function cancelProjectLink() {
    if (!requestedProjectLink.present || linkCanceled.current) return
    linkCanceled.current = true
    setOpeningCollaboration(false)
    window.history.replaceState(null, '', withoutProjectParam(window.location.href))
  }
  function select(project) {
    cancelProjectLink()
    release.back()
    close()
    pick(false)
    expand(false)
    setToast('')
    update({ current: project.id })
    setTimeout(() => {
      if (!project.kind) inputRef.current?.focus()
    }, 0)
  }
  function start(text = '') {
    const existing =
      !text &&
      projects.find(
        (x) =>
          x.backend === 'kernel' && !x.remoteId && !x.inFlight && !x.title && !x.drafts.start?.text,
      )
    const item = existing || kernelProject(text)
    if (!existing) setState((s) => ({ ...s, projects: [item, ...s.projects] }))
    select(item)
  }
  function add() {
    start()
  }
  async function translateProject() {
    const active = actions.current
    if (!active?.canTranslate) return
    try {
      const result = await active.translate()
      if (!result || active.project !== actions.current?.project) return
      update({ en: false })
      notify(result.added ? '已补充项目译文' : '已使用现有中文译词')
    } catch (error) {
      notify(issue(error.code || 'TRANSLATION_FAILED', t))
    }
  }
  function choose(developer) {
    setOpeningCollaboration(false)
    update({ developer })
    menuSet('')
  }
  function clearTarget() {
    if (target.current) target.current.removeAttribute('data-picked')
    target.current = null
  }
  function clearLocation() {
    if (!located.current) return
    const { el, timeout } = located.current
    clearTimeout(timeout)
    el.removeAttribute('data-rule-location')
    located.current = null
  }
  useEffect(
    () => clearLocation,
    [p.id, p.actor, p.preview?.id, p.versions.length, delivery, picking],
  )
  function locate(id, record) {
    clearLocation()
    if (delivery) return t('请先返回试用。', 'Return to the trial first.')
    if (picking) return t('请先退出选择元素。', 'Exit selection mode first.')
    const selectors = {
      post: '.post-box',
      review: '.post-box',
      access: '.board .zero',
      book: '.schedule .cta',
      overlap: '.calendar',
      cancel: '.schedule .app-tabs',
      staff: '.calendar',
      discount: '.price [data-discount]',
      total: '.price .total, .price .form-error',
    }
    const el =
      record != null
        ? [...stage.current.querySelectorAll('[data-record-id]')].find(
            (n) => n.dataset.recordId === String(record),
          )
        : stage.current.querySelector(selectors[id])
    if (!el || !el.getClientRects().length)
      return t('当前视图没有对应项，请检查筛选后重试。', 'Check the current filter and try again.')
    el.setAttribute('data-rule-location', '')
    el.scrollIntoView({ block: 'nearest' })
    located.current = { el, timeout: setTimeout(clearLocation, 3200) }
    return t('已在右侧标出', 'Highlighted on the right')
  }
  function highlight(e) {
    if (!picking) return
    const n = e.target.closest('[data-ref]')
    if (n !== target.current) {
      clearTarget()
      if (n) {
        n.setAttribute('data-picked', '')
        target.current = n
      }
    }
  }
  function capture(e) {
    if (!picking) return
    e.preventDefault()
    e.stopPropagation()
    const n = e.target.closest('[data-ref]')
    if (!n) return
    const ref = n.dataset.ref
    save({ ...p, drafts: { ...p.drafts, [p.actor]: { ...p.drafts[p.actor], ref } } })
    pick(false)
    clearTarget()
    inputRef.current?.focus()
  }
  function changeWidth(px) {
    update({
      width: Math.max(
        310,
        Math.min(window.innerWidth - (sidebar.current?.offsetWidth || 0) - 480, px),
      ),
    })
  }
  useEffect(() => {
    if (!picking) clearTarget()
  }, [picking])
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(state))
    } catch {
      notify(t('存储空间不足，当前更改只保留到关闭页面。', 'Storage full. Changes are temporary.'))
    }
    document.documentElement.lang = en ? 'en' : 'zh-CN'
    document.title = `${title(p, t)} · AISEP`
  }, [state])
  useEffect(() => {
    const handle = (e) => {
      if (e.key === 'Escape' && !modal) {
        menuSet('')
        if (picking) {
          pick(false)
          clearTarget()
        } else expand(false)
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !modal) {
        e.preventDefault()
        dialog('search')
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
  }, [modal, picking, p.id, en])
  const button = (id, I, label, fn, tail) => (
    <button
      key={id}
      onClick={() => {
        menuSet('')
        fn()
      }}
    >
      <I size={17} />
      {label}
      {tail}
    </button>
  )
  const directory = projectListings(projects, t)
  const searchText = query.trim().toLowerCase()
  const searchResults = directory.filter(({ name, project }) =>
    name.toLowerCase().includes(searchText) || project.remoteId?.includes(searchText),
  )
  const projectTitle = title(p, t)
  const switchIdentity = t('切换试用身份', 'Switch trial identity')
  const actorName = names[p.actor]
  const actorRole = role(k, p.actor, t)
  const identityLabel = `${switchIdentity} · ${actorName} · ${actorRole}`
  const header = (
    <header className="bar chat-bar">
      <IconButton
        className="open-sidebar"
        label={t('项目列表', 'Project list')}
        as={SidebarSimple}
        onClick={() => {
          if (innerWidth < 1140) dialog('search')
          else update({ collapsed: false })
        }}
      />
      <button
        className="title-btn"
        title={`${projectTitle} · ${t('重命名项目', 'Rename project')}`}
        onClick={() => dialog('rename')}
      >
        <strong>{projectTitle}</strong>
        <PencilSimple size={15} />
      </button>
      {k && (
        <IconButton
          as={ClockCounterClockwise}
          size={19}
          label={t('版本历史', 'Version history')}
          onClick={() => dialog('history')}
        />
      )}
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
  const summary = (
    <div className="pop end">
      <IconButton
        as={DotsThree}
        size={22}
        label={t('更多操作', 'More options')}
        aria-expanded={menu === 'options'}
        onClick={() => toggleMenu('options')}
      />
      {menu === 'options' && (
        <div className="dropdown">
          {k &&
            !p.preview &&
            release.versions.length > 0 &&
            button('delivery', Code, t('工程与代码', 'Builds and code'), () => {
              pick(false)
              release.choose(release.current?.id || release.versions[0].id)
            })}
          {button('rename', PencilSimple, t('重命名项目', 'Rename project'), () =>
            dialog('rename'),
          )}
          {k &&
            button('history', ClockCounterClockwise, t('版本历史', 'Version history'), () =>
              dialog('history'),
            )}
          {k &&
            !p.preview &&
            button('reset', ArrowCounterClockwise, t('重置试用数据', 'Reset trial data'), () =>
              dialog('reset'),
            )}
          {button('info', Info, t('关于这个原型', 'About this prototype'), () => dialog('info'))}
        </div>
      )}
    </div>
  )
  return (
    <div
      className={`shell ${collapsed ? 'collapsed' : ''} ${expanded ? 'expanded' : ''}`}
      style={width ? { '--chat': width + 'px' } : {}}
    >
      <aside className="sidebar" ref={sidebar}>
        <header>
          <div className="wordmark">
            <Brand size={30} />
            <strong>AISEP</strong>
          </div>
          <IconButton
            as={SidebarSimple}
            size={19}
            label={t('收起侧栏', 'Collapse sidebar')}
            onClick={() => update({ collapsed: true })}
          />
        </header>
        <nav className="actions">
          <button className="new" onClick={add}>
            <Plus size={18} weight="bold" />
            {t('新建项目', 'New project')}
          </button>
          <button onClick={() => dialog('search')}>
            <MagnifyingGlass size={18} />
            {t('搜索项目', 'Search')}
            <span className="shortcut" aria-hidden="true">
              <kbd>Ctrl</kbd>
              <kbd>K</kbd>
            </span>
          </button>
        </nav>
        <div className="group-title">{t('最近项目', 'Recent projects')}</div>
        <RecentProjects entries={directory} current={p.id} {...{ select, t }} />
        <div className="side-bottom">
          <Perspective {...{ developer, t, choose }} />
          <div className="pop above" {...localeMenu.container}>
            <button type="button" className="language" {...localeMenu.button}>
              <GlobeSimple size={18} />
              {en ? 'English' : '简体中文'}
              <CaretUpDown size={14} />
            </button>
            {localeMenu.open && (
              <div id={localeMenu.id} className="dropdown" role="group" aria-label={t('界面语言', 'Interface language')}>
                {[false, true].map((english) => (
                  <button
                    type="button"
                    key={String(english)}
                    lang={english ? 'en' : 'zh-CN'}
                    aria-pressed={english === en}
                    onClick={() => {
                      localeMenu.dismiss()
                      update({ en: english })
                    }}
                  >
                    <Translate size={17} />
                    {english ? 'English' : '简体中文'}
                    {english === en && <Check size={16} />}
                  </button>
                ))}
                {live && actions.current?.canTranslate && (
                  <button type="button" onClick={() => {
                    localeMenu.dismiss()
                    translateProject()
                  }}>
                    <Translate size={17} />
                    {t('翻译此项目为中文', 'Translate project to Chinese')}
                  </button>
                )}
              </div>
            )}
          </div>
          <button className="identity" onClick={() => dialog('info')}>
            <span className="avatar">
              <Cube size={18} weight="duotone" />
            </span>
            <span>
              <b>{t('我的工作区', 'My workspace')}</b>
              <small>
                {live
                  ? connection === 'ready'
                    ? t('本机 Kernel', 'Local Kernel')
                    : connection === 'checking'
                      ? t('正在连接', 'Connecting')
                      : t('内核离线', 'Kernel offline')
                  : t('本地样例', 'Local example')}
              </small>
            </span>
            <DotsThree size={20} />
          </button>
        </div>
      </aside>
      {live ? (
        <KernelWorkspace
          key={p.id}
          {...{
            p,
            patch,
            developer,
            initialView,
            initialRunId: initialView && requestedCollaboration.runId,
            t,
            en,
            header,
            split,
            expanded,
            expand,
            inputRef,
            notify,
            actions,
          }}
        />
      ) : (
        <>
          <section className="chat-panel">
            {header}
            <Conversation
              key={p.id}
              {...{
                p,
                save,
                t,
                en,
                notify,
                locate,
                observed: observedPost(observations, p),
                job: release.matches ? release.job : null,
                edit: () => dialog('edit'),
                picking,
                setPicking: (next) => {
                  if (next) release.back()
                  pick(next)
                },
                inputRef,
              }}
            />
            {split}
          </section>
          <main className="stage">
            <header className="bar stage-bar">
              {delivery ? (
                <button className="back-to-trial" onClick={release.back}>
                  <ArrowLeft size={17} />
                  {t('返回试用', 'Back to trial')}
                </button>
              ) : (
                <div className="bar-title">
                  <Monitor size={19} weight="duotone" />
                  <b>{t('试用原型', 'Prototype')}</b>
                </div>
              )}
              {!delivery && (k === 'music' || k === 'board') && (
                <div className="pop user-menu" {...roleMenu.container}>
                  <button
                    type="button"
                    {...roleMenu.button}
                    aria-label={identityLabel}
                    title={identityLabel}
                  >
                    <span aria-hidden="true" className={`avatar color-${p.actor}`}>
                      {actorName[0]}
                    </span>
                    {actorName}
                    {!actorName.endsWith(actorRole) && <span className="role-name">{actorRole}</span>}
                    <CaretDown size={13} />
                  </button>
                  {roleMenu.open && (
                    <div className="dropdown" id={roleMenu.id} role="group" aria-label={switchIdentity}>
                      <small>{switchIdentity}</small>
                      {actors(k).map((id) => (
                        <button
                          type="button"
                          key={id}
                          aria-pressed={id === p.actor}
                          onClick={() => {
                            roleMenu.dismiss()
                            pick(false)
                            setToast('')
                            save({ ...p, actor: id })
                          }}
                        >
                          <span aria-hidden="true" className={`avatar color-${id}`}>
                            {names[id][0]}
                          </span>
                          {names[id]}
                          <small>{role(k, id, t)}</small>
                          {id === p.actor && <Check size={16} />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
              <div className="tool-right">
                <IconButton
                  as={expanded ? ArrowsInSimple : ArrowsOutSimple}
                  label={
                    expanded
                      ? t('退出全屏', 'Restore')
                      : delivery
                        ? t('放大工程', 'Expand build')
                        : t('放大原型', 'Expand prototype')
                  }
                  onClick={() => {
                    expand(!expanded)
                    pick(false)
                  }}
                />
                {k && !p.preview && <ReleaseAction {...{ release, dialog, t }} />}
                {summary}
              </div>
            </header>
            {developer && !delivery && <SampleDetails {...{ p, t, start }} />}
            {p.preview && (
              <div className="preview-banner">
                <div>
                  <b>{t('改动预览', 'Preview')}</b>
                  <small>{t('试填记录仅在预览中有效', 'Preview entries are temporary')}</small>
                </div>
                <button className="quiet" onClick={() => save(resolvePreview(p, false))}>
                  {t('放弃', 'Discard')}
                </button>
                <button className="primary" onClick={() => save(resolvePreview(p, true))}>
                  <Check size={16} />
                  {t('采用改动', 'Apply changes')}
                </button>
              </div>
            )}
            {picking && (
              <div className="preview-banner">
                <CursorClick size={18} />
                {t('点击原型中的元素，在对话里引用', 'Select an element to reference in chat')}
                <button
                  className="quiet"
                  onClick={() => {
                    pick(false)
                    clearTarget()
                  }}
                >
                  {t('退出选择', 'Cancel')}
                </button>
              </div>
            )}
            <div className={'stage-inner ' + mode}>
              <div
                ref={stage}
                className={`surface ${picking ? 'picking' : ''}`}
                onMouseDownCapture={(e) => {
                  if (picking) e.preventDefault()
                }}
                onClickCapture={capture}
                onMouseOver={highlight}
                onMouseLeave={clearTarget}
                onFocusCapture={highlight}
                onKeyDownCapture={(e) => {
                  if (picking && (e.key === 'Enter' || e.key === ' ')) capture(e)
                }}
              >
                {delivery ? (
                  <GenerationPanel {...{ release, p, t, dialog, notify }} />
                ) : Product ? (
                  <Product
                    key={[p.id, p.actor, p.preview?.id].join('.')}
                    onBoardRead={onBoardRead}
                    {...{
                      p: { ...p, names },
                      t,
                      en,
                      save: ({ names: _, ...next }) => save(next),
                      notify,
                    }}
                  />
                ) : (
                  <div className="blank-stage">
                    <AppWindow size={44} weight="duotone" />
                    <b>
                      {p.question
                        ? t('回答后即可试用', 'Answer to begin')
                        : t('原型会出现在这里', 'Your prototype will appear here')}
                    </b>
                  </div>
                )}
              </div>
            </div>
          </main>
        </>
      )}
      {toast && <Feedback>{toast}</Feedback>}
      {modal === 'edit' && <Edit {...{ p, t, close, save }} />}
      {['review', 'deploy', 'account', 'stop'].includes(modal) && (
        <GenerationDialog key={modal} {...{ modal, p, t, close, release, notify }} />
      )}
      {modal === 'history' && (
        <Modal title={t('版本历史', 'Version history')} close={close} t={t}>
          <div className="history">
            <p className="hint">
              {t(
                '只读查看，不会切换右侧原型。',
                'Viewing an older version won’t change the prototype.',
              )}
            </p>
            {p.versions
              .map((rules, i) => (
                <Summary
                  key={i}
                  num={i + 1}
                  r={rules}
                  p={p}
                  t={t}
                  past={i !== p.versions.length - 1 || !!p.preview}
                  compact={i === p.versions.length - 1 && !p.preview}
                />
              ))
              .reverse()}
          </div>
        </Modal>
      )}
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
                  if (live && p.remoteId) {
                    const { project } = await api(`${root}/${p.remoteId}/title`, {
                      method: 'PUT',
                      body: { title: name },
                    })
                    patch(p.id, { title: project.title, updatedAt: project.updatedAt })
                  } else patch(p.id, { title: name })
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
              maxLength={live ? 32 : 48}
              onChange={(e) => setRenamed(e.target.value)}
            />
            <footer>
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
      {modal === 'reset' && (
        <Modal title={t('重置试用数据？', 'Reset trial data?')} t={t} close={close}>
          <p>
            {t(
              '当前项目的试填和记录将被样例数据替换。规则和对话会保留。',
              'This replaces trial entries in this project with example data, keeping the conversation and rules.',
            )}
          </p>
          <footer>
            <button className="outline" onClick={close}>
              {t('返回', 'Back')}
            </button>
            <button
              className="danger"
              onClick={() => {
                const fresh = create(k, true)
                save({
                  ...fresh,
                  id: p.id,
                  title: p.title,
                  rules: p.rules,
                  versions: p.versions,
                  turns: p.turns,
                })
                close()
                notify(t('已恢复样例数据', 'Examples restored'))
              }}
            >
              {t('重置数据', 'Reset data')}
            </button>
          </footer>
        </Modal>
      )}
      {modal === 'info' && (
        <Modal title={t('关于此工作区', 'About this workspace')} close={close} t={t}>
          <p>
            {t(
              '新项目使用本机 Kernel。项目理解和试用原型共用一份工作版。切换到开发者版，可以查看规则、检查结果和模型用量。',
              'New projects use the local Kernel. The business summary and trial share one working version. Developer view shows rules, checks and usage.',
            )}
          </p>
          <p>
            {t(
              '切换视图不会改变试用身份或权限。标有「样例」的项目保留在浏览器中，独立于内核项目。',
              'Changing views preserves your trial identity and permissions. Projects labeled Sample stay in this browser, separate from Kernel projects.',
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
