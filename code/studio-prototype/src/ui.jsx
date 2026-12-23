import React, { useEffect, useRef } from 'react'
import {
  Stack,
  X,
  PianoKeys,
  ChatsCircle,
  Calculator,
  FolderSimple,
  CheckCircle,
  CaretDown,
  ArrowRight,
} from '@phosphor-icons/react'
import { differences } from './business.mjs'
export const Brand = ({ size = 26 }) => <Stack weight="fill" className="brand-mark" size={size} />
export function KindIcon({ kind, size = 18 }) {
  const I = { music: PianoKeys, board: ChatsCircle, price: Calculator }[kind] || FolderSimple
  return <I size={size} weight="duotone" className={`kind-icon ${kind || 'empty'}`} />
}
export function IconButton({ as: I, label, children, size = 18, className = '', ...props }) {
  return (
    <button type="button" className={`icon ${className}`} aria-label={label} {...props}>
      {I ? <I size={size} /> : children}
    </button>
  )
}
export function Modal({ title, close, children, t, wide = false }) {
  const ref = useRef()
  useEffect(() => {
    const n = ref.current
    n.showModal()
    return () => n.close()
  }, [])
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
      aria-label={title}
      className={wide ? 'wide' : ''}
    >
      <div className="dialog-in">
        <header>
          <h2>{title}</h2>
          <IconButton label={t('关闭', 'Close')} as={X} onClick={close} />
        </header>
        {children}
      </div>
    </dialog>
  )
}
export function Diff({ p, t, from, to }) {
  return differences(p.kind, from, to, t).map(([label, before, after]) => (
    <div className="diff" key={label}>
      <span>{label}</span>
      <s>{before}</s>
      <ArrowRight size={14} />
      <b>{after}</b>
    </div>
  ))
}
export const Feedback = ({ children }) => (
  <div role="status" className="feedback">
    <CheckCircle weight="fill" size={18} />
    {children}
  </div>
)
export function Field({ label, children }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  )
}
export function Choice({ children, ...props }) {
  return (
    <div className="choice">
      <select {...props}>{children}</select>
      <CaretDown size={14} />
    </div>
  )
}

export const nameOf = (p, id) => (p.live ? id.slice(2) : p.names[id])
export const colorOf = (p, id) => (p.live ? (id === p.actor ? 'a' : 'c') : id)
export function AppTitle({ icon: I, title, children }) {
  return (
    <div className="product-head">
      <div className="app-logo">
        <I size={23} weight="fill" />
      </div>
      <h2>{title}</h2>
      {children}
    </div>
  )
}
