import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { tr } from './business.mjs'

export function mount(Product, spec) {
  const { en, kind, rules } = spec,
    t = tr(en)
  function Application() {
    const [p, save] = useState(kind === 'price' ? { kind, rules } : null)
    const [message, setMessage] = useState(''),
      [error, fail] = useState('')
    const timer = useRef(),
      pending = useRef(false)
    const notify = (value) => {
      clearTimeout(timer.current)
      setMessage(value)
      timer.current = setTimeout(() => setMessage(''), 3200)
    }
    async function reload(clearKey) {
      const response = await fetch('/api/me')
      if (!response.ok) {
        location.reload()
        return
      }
      const live = await response.json()
      const { rows } = await window.aisep.query(kind === 'music' ? 'schedule' : 'feed')
      save((prev) => ({
        ...(prev?.live.id === live.id ? prev : {}),
        kind,
        rules,
        live,
        actor: 'u:' + live.id,
        rows: rows.map(({ _id, _createdBy, ...data }) => ({
          ...data,
          id: _id,
          owner: 'u:' + _createdBy,
        })),
        ...(clearKey && { [clearKey]: '' }),
      }))
    }
    useEffect(() => {
      if (kind === 'price') return
      const refresh = () => {
        if (!pending.current)
          reload().catch(() =>
            fail(t('读取失败，请刷新页面。', 'Could not load data. Refresh the page.')),
          )
      }
      refresh()
      window.addEventListener('focus', refresh)
      return () => window.removeEventListener('focus', refresh)
    }, [])
    async function run(command, input, clearKey) {
      if (pending.current) return false
      pending.current = true
      let written = false
      try {
        const reply = await window.aisep.command(command, input)
        written = reply.status === 'ok'
        await reload(written ? clearKey : null)
        if (!written) throw Error('declined')
        return true
      } catch {
        if (!written) await reload().catch(() => {})
        fail(
          written
            ? t('已保存，请刷新查看。', 'Saved. Reload to see the change.')
            : t(
                '未能确认操作，请刷新核对后再试。',
                'Could not confirm the change. Refresh before retrying.',
              ),
        )
        return false
      } finally {
        pending.current = false
      }
    }
    return (
      <>
        {p && <Product {...{ p, save, t, en, run, notify }} />}
        {message && (
          <div className="live-notice" role="status">
            {message}
          </div>
        )}
        {error && (
          <dialog
            ref={(node) => {
              if (node && !node.open) node.showModal()
            }}
            onCancel={() => fail('')}
          >
            <div className="dialog-in">
              <p>{error}</p>
              <footer>
                <button className="primary" onClick={() => fail('')}>
                  {t('知道了', 'OK')}
                </button>
              </footer>
            </div>
          </dialog>
        )}
      </>
    )
  }
  createRoot(document.getElementById('root')).render(<Application />)
}
