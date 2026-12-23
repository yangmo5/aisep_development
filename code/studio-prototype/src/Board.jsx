import React, { useState } from 'react'
import {
  ChatsCircle,
  LockSimple,
  PaperPlaneTilt,
  Trash,
  Check,
  WarningCircle,
} from '@phosphor-icons/react'
import { isTeacher, needsReview, records, trial, visibleMessages, uuid } from './business.mjs'
import { Modal, IconButton, AppTitle, nameOf, colorOf } from './ui.jsx'
export function Board({ p, save, t, en, notify, run, onBoardRead }) {
  const a = p.actor,
    all = records(p),
    visible = visibleMessages(p),
    review = needsReview(p),
    key = `post${a}${p.preview ? 'draft' : ''}`
  const [filter, setFilter] = useState('all'),
    [remove, setRemove] = useState(''),
    [error, setError] = useState(false)
  const body = p[key] || '',
    pending = visible.filter((m) => !m.approved),
    items =
      filter === 'all' ? visible : filter === 'own' ? visible.filter((m) => m.owner === a) : pending
  const list = React.useRef(null)
  React.useLayoutEffect(() => {
    if (!onBoardRead || !list.current) return
    const ids = [...list.current.querySelectorAll('article[data-record-id]')].map(
      (el) => el.dataset.recordId,
    )
    onBoardRead(p, ids, filter === 'all')
  }, [onBoardRead, all, a, filter, p.preview?.id, p.versions?.length])
  async function send() {
    if (!body.trim()) {
      setError(true)
      return
    }
    if (a === 'x') return
    if (run) {
      if (!(await run('post', { body: body.trim() }, key))) return
    } else
      save({
        ...trial(p, [
          {
            id: uuid(),
            trialEntry: true,
            when: Date.now(),
            owner: a,
            body: body.trim(),
            approved: !review,
          },
          ...all,
        ]),
        [key]: '',
      })
    setFilter('all')
    notify(review ? t('已提交，等待老师审核', 'Sent for review') : t('留言已发布', 'Posted'))
  }
  async function approve(id) {
    if (!isTeacher(p)) return
    if (run) {
      if (!(await run('approve', { id }))) return
    } else
      save(
        trial(
          p,
          all.map((m) => (m.id === id ? { ...m, approved: true } : m)),
        ),
      )
    notify(t('已通过，全班可见', 'Approved and visible to the class'))
  }
  return (
    <div className="product board">
      <AppTitle icon={ChatsCircle} title={t('班级留言板', 'Class board')} />
      {a === 'x' ? (
        <div className="zero">
          <LockSimple size={30} />
          <h3>{t('仅班级成员可访问', 'Class members only')}</h3>
        </div>
      ) : (
        <div className="board-body" ref={list}>
          <div
            className="post-box"
            data-error={error || undefined}
            data-ref={t('发布留言', 'New post')}
          >
            <textarea
              aria-label={t('留言内容', 'Message')}
              aria-invalid={error}
              placeholder={t('想和大家分享什么？', 'Share something with your class…')}
              maxLength={500}
              value={body}
              onChange={(e) => {
                save({ ...p, [key]: e.target.value })
                setError(false)
              }}
            />
            <div>
              {error ? (
                <span className="error-text" role="alert">
                  <WarningCircle size={16} weight="fill" />
                  {t('请先写下留言。', 'Write a message first.')}
                </span>
              ) : (
                <small>
                  {review
                    ? t('老师审核后全班可见', 'Visible after approval')
                    : t('发布后全班可见', 'Visible immediately')}
                </small>
              )}
              <button className="cta" data-ref={t('发布按钮', 'Post button')} onClick={send}>
                <PaperPlaneTilt size={16} />
                {t('发布', 'Post')}
              </button>
            </div>
          </div>
          <nav className="app-tabs">
            {[
              ['all', t('全部留言', 'All posts')],
              ['own', t('我的留言', 'My posts')],
              ...(isTeacher(p) ? [['pending', t('待审核', 'Pending')]] : []),
            ].map(([id, label]) => (
              <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>
                {label}
                {id === 'pending' && <span className="count">{pending.length}</span>}
              </button>
            ))}
          </nav>
          {items.map((m) => (
            <article
              key={m.id}
              data-record-id={onBoardRead ? m.id : undefined}
              data-ref={m.body.slice(0, 28)}
            >
              <div className={'avatar color-' + colorOf(p, m.owner)}>{nameOf(p, m.owner)[0]}</div>
              <div>
                <h4>
                  {nameOf(p, m.owner)}{' '}
                  <small>
                    {m.when &&
                      new Date(m.when).toLocaleString(en ? 'en-US' : 'zh-CN', {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: false,
                      })}
                  </small>
                  {!m.approved && <em>{t('待审核', 'Pending')}</em>}
                </h4>
                <p>{m.body}</p>
              </div>
              {!m.approved && isTeacher(p) && (
                <button className="outline approve" onClick={() => approve(m.id)}>
                  <Check size={15} />
                  {t('通过', 'Approve')}
                </button>
              )}
              {m.owner === a && (
                <IconButton
                  label={t('删除留言', 'Remove post')}
                  as={Trash}
                  onClick={() => setRemove(m.id)}
                />
              )}
            </article>
          ))}
          {!items.length && (
            <div className="zero">{t('这里还没有留言', 'No messages here yet')}</div>
          )}
        </div>
      )}
      {remove && (
        <Modal t={t} title={t('删除这条留言？', 'Remove your post?')} close={() => setRemove('')}>
          <p>{visible.find((m) => m.id === remove)?.body}</p>
          <footer>
            <button className="outline" onClick={() => setRemove('')}>
              {t('返回', 'Back')}
            </button>
            <button
              className="danger"
              onClick={async () => {
                if (run) {
                  if (!(await run('remove', { id: remove }))) return
                } else
                  save(
                    trial(
                      p,
                      all.filter((m) => m.id !== remove || m.owner !== a),
                    ),
                  )
                setRemove('')
                notify(t('已删除', 'Removed'))
              }}
            >
              {t('删除', 'Remove')}
            </button>
          </footer>
        </Modal>
      )}
    </div>
  )
}
