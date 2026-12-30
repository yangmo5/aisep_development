import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowCounterClockwise,
  Camera,
  CaretDown,
  Check,
  DotsThree,
  Eyes,
  ArrowSquareOut,
  Selection,
  X,
} from '@phosphor-icons/react'
import { IconButton } from './ui.jsx'
import { trialPeople, trialScope } from './trial-people.mjs'

// Moving within a menu previews no identity. Only activating an item changes the trial.
export function usePopup(trigger, open, setOpen) {
  const root = useRef(),
    id = useId()
  function dismiss() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }
  useLayoutEffect(() => {
    const el = root.current
    if (!open || !el) return
    const close = () => setOpen(false)
    const outside = (e) => {
      if (!el.contains(e.target)) close()
    }
    const first = el.querySelector('[aria-pressed="true"]') || el.querySelector('.dropdown button')
    first?.focus({ preventScroll: true })
    first?.scrollIntoView({ block: 'nearest' })
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    window.addEventListener('blur', close)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      window.removeEventListener('blur', close)
    }
  }, [open, setOpen])
  function onKeyDown(e) {
    if (e.key === 'Escape' && open) {
      e.preventDefault()
      e.stopPropagation()
      dismiss()
      return
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    if (!open) {
      setOpen(true)
      return
    }
    const items = [...root.current.querySelectorAll('.dropdown button')]
    const current = items.indexOf(e.target)
    const next = e.key === 'ArrowUp' ? (current < 0 ? items.length - 1 : current - 1) : current + 1
    items[
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? items.length - 1
          : (next + items.length) % items.length
    ]?.focus()
  }
  return {
    open,
    id,
    dismiss,
    container: { ref: root, onKeyDown },
    button: {
      ref: trigger,
      'aria-expanded': open,
      'aria-controls': open ? id : undefined,
      onClick: () => setOpen(!open),
    },
  }
}

function Avatar({ person }) {
  return (
    <span aria-hidden="true" className={'avatar color-' + person.color}>
      {person.initial}
    </span>
  )
}
export function TrialIdentity({ kernel, actor, bridge, t }) {
  const trigger = useRef()
  const [open, setOpen] = useState(false)
  const menu = usePopup(trigger, open, setOpen)
  const people = trialPeople(kernel, t(true, false))
  const active = people.find((p) => p.id === actor)
  if (!active) return null
  const title = t('切换试用身份', 'Switch trial identity')
  const identity = `${title} · ${active.name} · ${active.role}`
  const note = {
    shared: t('所有试用身份都能看到同一组记录', 'Everyone sees the same records.'),
    own: t('每个人只看到自己创建的记录', 'Each person sees only records they created.'),
    mixed: t('部分记录共享，其余按权限显示', 'Some records are shared. Other access varies.'),
    unknown: t('切换身份，查看对应的记录和权限', 'See what each person can access.'),
  }[trialScope(kernel)]
  return (
    <div className="pop user-menu k-people" {...menu.container}>
      <button
        type="button"
        {...menu.button}
        aria-label={identity}
        title={identity}
      >
        <Avatar person={active} />
        <span className="k-person-details">
          <span className="k-trial-caption">{t('试用身份', 'Trying as')}</span>
          <span className="k-person-line">
            <span className="k-name">{active.name}</span>
            <span className="role-name">{active.role}</span>
          </span>
        </span>
        <CaretDown size={13} weight="bold" />
      </button>
      {menu.open && (
        <div className="dropdown" id={menu.id} role="group" aria-label={title}>
          <div className="k-identity-menu-head">
            <b>{title}</b>
            <small>{note}</small>
          </div>
          {people.map((person) => (
            <button
              type="button"
              key={person.id}
              aria-pressed={person.id === actor}
              onClick={() => {
                menu.dismiss()
                if (person.id !== actor) bridge.current?.switchActor(person.id)
              }}
            >
              <Avatar person={person} />
              <span className="k-identity-option">
                <b>{person.name}</b>
                <small>{person.role}</small>
              </span>
              {person.id === actor && (
                <>
                  <span aria-hidden="true" className="k-identity-current">
                    {t('当前', 'Current')}
                  </span>
                  <Check size={16} weight="bold" />
                </>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
export function TrialActions({ kernel, bridge, picking, more, frameState, capturing, onCapture, onOpenTrialWindow, t }) {
  const [open, setOpen] = useState(false)
  const menu = usePopup(more, open, setOpen)
  useEffect(() => {
    if (!picking) return
    function cancel(e) {
      if (e.key === 'Escape' && !document.querySelector('.k-toolbar [aria-expanded="true"]')) {
        e.stopPropagation()
        bridge.current?.setPicking(false)
      }
    }
    window.addEventListener('keydown', cancel, true)
    return () => window.removeEventListener('keydown', cancel, true)
  }, [picking, bridge])
  const title = picking ? t('取消选择', 'Cancel selection') : t('选择元素', 'Select element')
  const SelectIcon = picking ? X : Selection
  const captureTitle = t('将当前原型截图添加到对话', 'Add prototype screenshot to chat')
  return (
    <>
      <button
        type="button"
        className="k-select-tool"
        aria-pressed={picking}
        disabled={frameState === 'loading'}
        onClick={() => bridge.current?.setPicking(!picking)}
        aria-label={title}
        title={title}
        data-testid="kernel-select"
      >
        <SelectIcon size={18} />
        <span>{title}</span>
      </button>
      {onCapture && (
        <button
          type="button"
          className="k-select-tool k-capture-tool"
          disabled={frameState === 'loading' || capturing}
          onClick={onCapture}
          aria-label={captureTitle}
          title={captureTitle}
          data-testid="capture-prototype-screenshot"
        >
          <Camera size={18} />
          <span>{capturing ? t('截图中…', 'Capturing…') : t('截图', 'Screenshot')}</span>
        </button>
      )}
      {(!kernel.preview || onOpenTrialWindow) && (
        <div className="pop end k-more" {...menu.container}>
          <IconButton
            {...menu.button}
            as={DotsThree}
            size={22}
            label={t('更多试用操作', 'More trial options')}
          />
          {menu.open && (
            <div id={menu.id} className="dropdown">
              {onOpenTrialWindow && (
                <button type="button" onClick={() => { menu.dismiss(); onOpenTrialWindow() }}
                  title={t('打开时沿用当前试用身份；窗口内草稿独立，试用记录共用。', 'Opens as the current trial identity. Drafts are separate; trial records are shared.')}>
                  <ArrowSquareOut size={18} />
                  {t('在新窗口试用原型', 'Try prototype in new window')}
                </button>
              )}
              {!kernel.preview && kernel.canPreview && (
                <button
                  type="button"
                  onClick={() => {
                    menu.dismiss()
                    bridge.current?.reopen()
                  }}
                >
                  <Eyes size={18} />
                  {t('重新预览', 'Preview again')}
                </button>
              )}
              {!kernel.preview && !kernel.current?.presentation && (
                <button
                  type="button"
                  data-testid="upgrade-native-dsl"
                  onClick={() => {
                    menu.dismiss()
                    bridge.current?.upgradeNative?.()
                  }}
                >
                  <Selection size={18} />
                  {t('升级为新版交互原型', 'Upgrade prototype layout')}
                </button>
              )}
              {!kernel.preview && <button
                type="button"
                onClick={() => {
                  menu.dismiss()
                  bridge.current?.showReset()
                }}
              >
                <ArrowCounterClockwise size={17} />
                {t('重置试用数据', 'Reset trial data')}
              </button>}
            </div>
          )}
        </div>
      )}
    </>
  )
}
