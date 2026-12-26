import React, { useEffect, useRef } from 'react'
import {
  Stack,
  X,
  FolderSimple,
  CheckCircle,
} from '@phosphor-icons/react'

export const Brand = ({ size = 26 }) => <Stack weight="fill" className="brand-mark" size={size} />

export function KindIcon({ size = 18 }) {
  return <FolderSimple size={size} weight="duotone" className="kind-icon empty" />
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

export const Feedback = ({ children }) => (
  <div role="status" className="feedback">
    <CheckCircle weight="fill" size={18} />
    {children}
  </div>
)
