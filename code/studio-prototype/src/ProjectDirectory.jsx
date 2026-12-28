import React, { useEffect, useRef, useState } from 'react'
import { Archive, ArrowBendDownLeft, Trash } from '@phosphor-icons/react'
import { projectTitle } from './studio-helpers.mjs'
import { KindIcon } from './ui.jsx'

function sharedTitleStarts(entries) {
  const names = [...new Set(entries.filter(({ project }) => project.remoteId).map(({ name }) => name))].sort()
  const starts = new Map()
  for (let index = 1; index < names.length; index++) {
    const previous = Array.from(names[index - 1])
    const next = Array.from(names[index])
    const difference = previous.findIndex((char, offset) => char !== next[offset])
    const shared = difference === -1 ? previous.length : difference
    if (shared < 8) continue
    const split = /[\p{Ps}\s]/u.test(previous[shared - 1]) ? shared - 1 : shared
    for (const chars of [previous, next]) {
      const name = chars.join('')
      if (split < chars.length && split > (starts.get(name) || 0)) starts.set(name, split)
    }
  }
  return starts
}

export function projectListings(projects, t) {
  const counts = new Map()
  const entries = projects.map((project) => {
    const name = projectTitle(project, t)
    const key = name.toLowerCase()
    if (project.remoteId) counts.set(key, (counts.get(key) || 0) + 1)
    return { project, name, key }
  })
  const dateFormat = new Intl.DateTimeFormat(t('zh-CN', 'en-US'), {
    dateStyle: 'medium', timeStyle: 'medium',
  })
  const starts = sharedTitleStarts(entries)
  return entries.map(({ project, name, key }) => {
    const timestamp = project.remoteId ? Date.parse(project.updatedAt) : NaN
    const updated = Number.isFinite(timestamp)
      ? `${t('更新于', 'Updated')} ${dateFormat.format(timestamp)}`
      : ''
    const projectNumber = project.remoteId && counts.get(key) > 1
      ? `${t('项目编号', 'Project ID')} · ${project.remoteId}`
      : ''
    return { project, name, updated, projectNumber, sharedStart: starts.get(name) }
  })
}

function RecentTitle({ name, sharedStart }) {
  if (!sharedStart) return <span className="project-name">{name}</span>
  const chars = Array.from(name)
  return (
    <span className="project-name project-name-with-tail">
      <span>{chars.slice(0, sharedStart).join('')}</span>
      <span className="project-name-tail">{chars.slice(sharedStart).join('')}</span>
    </span>
  )
}

function ProjectMeta({ entry }) {
  const { project, updated, projectNumber } = entry
  if (!updated && !projectNumber) return null
  return (
    <span className="project-meta">
      {updated && <time dateTime={project.updatedAt}>{updated}</time>}
      {projectNumber && <span>{projectNumber}</span>}
    </span>
  )
}

export function RecentProjects({ entries, current, collapsed = false, select, onArchive, t }) {
  const [peek, setPeek] = useState(null)
  const card = useRef()
  const entry = peek && entries.find(({ project }) => project.id === peek.id)

  useEffect(() => {
    if (!peek) return
    const dismiss = () => setPeek(null)
    const escape = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      dismiss()
      if (document.activeElement === peek.anchor) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    window.addEventListener('resize', dismiss)
    window.addEventListener('blur', dismiss)
    document.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('blur', dismiss)
      document.removeEventListener('keydown', escape)
    }
  }, [peek])

  function reveal(event, activeEntry) {
    const anchor = event.currentTarget
    if (event.type === 'focus' && !anchor.matches(':focus-visible')) return
    const name = anchor.querySelector('.project-name')
    if (!collapsed && !activeEntry.project.remoteId && name && name.scrollWidth <= name.clientWidth) return
    const bounds = anchor.getBoundingClientRect()
    setPeek({ id: activeEntry.project.id, anchor, left: bounds.right + 10, top: bounds.top })
  }

  function leave(event) {
    if (!peek) return
    const next = event.relatedTarget
    if (next instanceof Node && (peek.anchor.contains(next) || card.current?.contains(next))) return
    if (event.type === 'pointerleave' && peek.anchor.matches(':focus-visible')) return
    setPeek(null)
  }

  function keepInView(event) {
    if (!peek) return
    const list = event.currentTarget.getBoundingClientRect()
    const bounds = peek.anchor.getBoundingClientRect()
    if (bounds.bottom <= list.top || bounds.top >= list.bottom) setPeek(null)
    else setPeek({ ...peek, top: Math.max(bounds.top, list.top), left: bounds.right })
  }

  return (
    <>
      <nav className="projects" aria-label={t('最近项目', 'Recent projects')} onScroll={keepInView}>
        {entries.map((item) => {
          const { project, name, updated, projectNumber } = item
          const isCurrent = current === project.id
          const canArchive = typeof onArchive === 'function' && !project.inFlight
          const archiveLabel = project.remoteId
            ? t(`归档「${name}」`, `Archive "${name}"`)
            : t(`移除未保存草稿「${name}」`, `Discard unsaved draft "${name}"`)
          return (
            <div className="project-row" key={project.id} data-current={isCurrent || undefined}>
              <button
                type="button"
                className="project-item-btn"
                data-project-id={project.remoteId}
                title={collapsed ? name : undefined}
                aria-label={project.remoteId || collapsed ? name : undefined}
                aria-description={[updated, projectNumber].filter(Boolean).join('. ') || undefined}
                aria-current={isCurrent ? 'page' : undefined}
                onPointerEnter={(event) => reveal(event, item)}
                onPointerLeave={leave}
                onFocus={(event) => reveal(event, item)}
                onBlur={leave}
                onClick={() => {
                  setPeek(null)
                  select(project)
                }}
              >
                <KindIcon />
                <RecentTitle {...item} />
                {(project.inFlight || project.preview || project.previewing) && (
                  <span
                    className="dot"
                    title={project.inFlight ? t('正在处理', 'Working') : t('预览中', 'Previewing')}
                  />
                )}
              </button>
              {canArchive && (
                <button
                  type="button"
                  className="project-archive-btn"
                  data-testid={project.remoteId ? `archive-project-${project.remoteId}` : 'discard-draft-project'}
                  title={archiveLabel}
                  aria-label={archiveLabel}
                  onClick={(event) => {
                    event.stopPropagation()
                    setPeek(null)
                    onArchive(project)
                  }}
                >
                  {project.remoteId ? <Archive size={14} /> : <Trash size={14} />}
                </button>
              )}
            </div>
          )
        })}
      </nav>
      {entry && (
        <div className="project-peek" ref={card} style={{ left: peek.left, '--peek-top': `${peek.top}px` }}
          aria-hidden="true" onPointerLeave={leave}>
          <b dir="auto">{entry.name}</b>
          <ProjectMeta entry={entry} />
        </div>
      )}
    </>
  )
}

export function ProjectSearchResults({ entries, current, select, t, resultsRef }) {
  return (
    <nav className="search-results projects" ref={resultsRef} aria-label={t('搜索结果', 'Search results')}>
      {entries.map((entry) => {
        const { project, name } = entry
        return (
          <button key={project.id} type="button" data-project-id={project.remoteId}
            aria-current={current === project.id ? 'page' : undefined} onClick={() => select(project)}>
            <KindIcon />
            <span className="project-search-label">
              <span className="project-name" dir="auto">{name}</span>
              <ProjectMeta {...{ entry }} />
            </span>
            <ArrowBendDownLeft size={15} aria-hidden="true" />
          </button>
        )
      })}
      {!entries.length && <p>{t('没有找到相关项目。', 'No matching projects.')}</p>}
    </nav>
  )
}
