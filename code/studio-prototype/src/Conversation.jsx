import React, { useState, useRef, useLayoutEffect } from 'react'
import {
  ArrowUp,
  ArrowRight,
  Paperclip,
  CaretRight,
  CaretDown,
  CheckCircle,
  CaretUp,
  X,
  CursorClick,
  Selection,
  FileText,
  PencilSimple,
  BookOpenText,
} from '@phosphor-icons/react'
import {
  activeRules,
  descriptions,
  inputKind,
  title,
  questionSet,
  sampleData,
  defaults,
  uuid,
} from './model.mjs'
import { Brand, Diff, IconButton, KindIcon } from './ui.jsx'
import { RuleRows } from './RuleRows.jsx'
import { isInquiry, samplePatch, sampleStart } from './intake.mjs'
import { Pending, TurnTrace } from './Activity.jsx'
export function Summary({
  p,
  t,
  locate,
  observed,
  job,
  r = activeRules(p),
  past = false,
  num,
  edit,
  compact = false,
}) {
  const [shown, setShown] = useState(!past),
    v = num || p.versions.length,
    from = p.preview && !past ? p.rules : p.versions[v - 2]
  if (!shown)
    return (
      <button type="button" className="old" aria-expanded="false" onClick={() => setShown(true)}>
        <FileText size={15} />
        {t('项目理解', 'Understanding')}
        <span>{p.preview && !past ? t('预览', 'Preview') : `V${v}`}</span>
        <CaretRight size={13} />
      </button>
    )
  return (
    <section className={'summary' + (past ? ' historical' : '') + (compact ? ' compact' : '')}>
      <div className="sum-title">
        <button
          type="button"
          aria-expanded={compact ? undefined : true}
          onClick={() => !compact && setShown(false)}
          disabled={compact}
        >
          <BookOpenText size={19} weight="duotone" />
          <b>{t('项目理解', 'Understanding')}</b>
          <small>{p.preview && !past ? t('预览', 'Preview') : `V${v}`}</small>
          {!compact && !past && <CaretDown size={13} />}
        </button>
        {!past && edit && (
          <IconButton
            label={t('修改规则', 'Edit rules')}
            as={PencilSimple}
            size={16}
            onClick={edit}
          />
        )}
        {past && (
          <IconButton label={t('收起', 'Collapse')} as={CaretUp} onClick={() => setShown(false)} />
        )}
      </div>
      <RuleRows {...{ p, t, r, from, v, locate, observed, job, compact, past }} />
      {(past || p.preview) && from && (
        <div className="inline-diff">
          <Diff p={p} t={t} from={from} to={r} />
        </div>
      )}
    </section>
  )
}
function Questions({ p, save, t, finish }) {
  const q = p.question,
    list = questionSet(q.kind, t).filter((x) => !Object.hasOwn(q.given, x.key)),
    current = list[q.index],
    answer = q.customMode?.[current.key] ? 'other' : q.answers[current.key]
  const update = (x) => save({ ...p, question: { ...q, ...x } }),
    choose = (val) =>
      update({
        answers: { ...q.answers, [current.key]: val },
        customMode: { ...q.customMode, [current.key]: val === 'other' },
      })
  const free = q.custom?.[current.key] || '',
    setFree = (value) => update({ custom: { ...q.custom, [current.key]: value } }),
    [err, setErr] = useState(false)
  function next() {
    let data = { ...q.answers }
    if (answer === 'other') {
      const v =
        samplePatch(q.kind, free)?.[current.key] ??
        (/^\d+$/.test(free) && q.kind !== 'board' ? +free : undefined)
      if (
        v === undefined ||
        (q.kind === 'music' && (v < 1 || v > 14)) ||
        (q.kind === 'price' && (v < 0 || v > 100))
      ) {
        setErr(true)
        return
      }
      data[current.key] = v
    }
    setErr(false)
    if (q.index < list.length - 1) update({ index: q.index + 1, answers: data })
    else
      finish(
        q.kind,
        q.text,
        { ...q.given, ...data },
        list.map((x) => [
          x.title,
          q.customMode?.[x.key]
            ? q.custom[x.key]
            : x.options.find(([id]) => id === data[x.key])?.[1] || String(data[x.key]),
          x.key,
        ]),
      )
  }
  return (
    <div className="questions">
      <div className="inline">
        <small className="progress-label">
          {t('确认细节', 'A few details')}{' '}
          <b>
            {q.index + 1} / {list.length}
          </b>
        </small>
        <IconButton
          label={t('返回编辑', 'Back to editing')}
          as={X}
          onClick={() =>
            save({ ...p, question: null, drafts: { ...p.drafts, [p.actor]: { text: q.text } } })
          }
        />
      </div>
      <h3>{current.title}</h3>
      {current.options
        .concat([['other', t('自己填写', 'Custom answer')]])
        .map(([id, label, desc], i) => (
          <button
            className="answer"
            key={id}
            aria-pressed={answer === id}
            onClick={() => {
              choose(id)
              setErr(false)
            }}
          >
            <span>
              {label}
              {i === 0 && <em>{t('AI 推荐', 'AI pick')}</em>}
              {answer === id && <CheckCircle weight="fill" size={19} />}
            </span>
            {desc && <small>{desc}</small>}
          </button>
        ))}
      {answer === 'other' && (
        <input
          autoFocus
          placeholder={
            q.kind === 'board'
              ? t('如：立即公开', 'e.g. immediate')
              : t('输入数值', 'Enter a number')
          }
          value={free}
          onChange={(e) => setFree(e.target.value)}
        />
      )}
      {err && (
        <div className="error-text">
          {t(
            '这个示例还无法处理这个选项，请换一种填写方式。',
            'Try another answer for this sample.',
          )}
        </div>
      )}
      <footer>
        {q.index > 0 && (
          <button
            className="quiet"
            onClick={() => {
              setErr(false)
              update({ index: q.index - 1 })
            }}
          >
            {t('上一题', 'Back')}
          </button>
        )}
        <button className="primary" disabled={answer === undefined} onClick={next}>
          {q.index === list.length - 1 ? t('提交回答', 'Submit') : t('下一题', 'Next')}
          <ArrowRight size={15} />
        </button>
      </footer>
    </div>
  )
}
export function startPreview(p, rules, source, ref, edit = false) {
  const answer = {
    text: source,
    edit,
    ref,
    reply: [
      '右边已经换成新规则了。先试试看，采用后只保留原来的记录。',
      'Try it on the right. Adopting keeps your original records and discards preview entries.',
    ],
  }
  return {
    ...p,
    drafts: { ...p.drafts, [p.actor]: {} },
    preview: { rules, rows: p.rows, id: uuid() },
    turns: [...p.turns, answer],
    quoteDraft: p.kind === 'price' ? { ...p.quote, rate: rules.rate } : undefined,
  }
}
export function resolvePreview(p, adopt) {
  const turns = p.turns.slice(),
    i = turns.length - 1
  turns[i] = {
    ...turns[i],
    reply: adopt
      ? ['已采用。原来的试用记录都保留了。', 'Applied. Your original trial records are intact.']
      : [
          '已放弃预览，原来的规则和记录都保留了。',
          'Preview discarded. Your original rules and records are intact.',
        ],
    v: adopt ? p.versions.length + 1 : undefined,
    status: adopt ? 'applied' : 'discarded',
  }
  const next = { ...p, turns, preview: null, quoteDraft: undefined }
  for (const key of Object.keys(next))
    if (key.startsWith('bookingPreview') || (key.startsWith('post') && key.endsWith('draft')))
      delete next[key]
  if (adopt) {
    next.rules = p.preview.rules
    next.versions = [...p.versions, next.rules]
    if (p.kind === 'price') next.quote = { ...p.quote, rate: next.rules.rate }
  }
  return next
}
export function Conversation({
  p,
  save,
  t,
  en,
  locate,
  observed,
  job,
  notify,
  edit,
  picking,
  setPicking,
  inputRef,
}) {
  const fileRef = useRef(),
    scroller = useRef(),
    d = p.drafts[p.actor] || {},
    text = d.text || '',
    setDraft = (patch) => save({ ...p, drafts: { ...p.drafts, [p.actor]: { ...d, ...patch } } })
  const latest = p.turns.length - 1
  const oldScope = p.question?.kind === 'board' && sampleStart(p.question.text) !== 'board'
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [p.id, p.turns.length, p.versions.length, p.preview?.id, p.question?.index, en, d.ref])
  const finish = (kind, source, options, answers = []) => {
    const rules = { ...defaults[kind], ...options },
      reply = {
        music: [
          '周历已经可以用了。点一块空白时间就能预约，换成教务身份可以代为取消。',
          'Pick a free slot to book it, or switch to staff to cancel it.',
        ],
        board: [
          '班级留言板准备好了。发一条留言，再切换身份看看谁能看到它。',
          'Post a message and switch identities to see who can read it.',
        ],
        price: [
          '输入原价和数量就能算出实付金额。你也可以修改默认折扣。',
          'Enter a unit price and quantity. You can also change the default discount.',
        ],
      }[kind]
    save({
      ...p,
      kind,
      title: p.title || undefined,
      rules,
      versions: [rules],
      question: null,
      drafts: {},
      rows: kind === 'board' ? sampleData(kind).filter((r) => r.approved) : [],
      turns: [...p.turns, { text: source, reply, v: 1, answers, status: 'applied' }],
    })
  }
  function send() {
    const s = text.trim()
    if (!s || p.preview || p.question) return
    setPicking(false)
    const kind = p.kind || sampleStart(s)
    const reply = (pair, status) =>
      save({
        ...p,
        turns: [...p.turns, { text: s, ref: d.ref, reply: pair, status }],
        drafts: { ...p.drafts, [p.actor]: {} },
      })
    if (!kind)
      return reply(
        inputKind(s) === 'board'
          ? [
              '谁可以发留言，谁可以看？当前只提供班级样例，发布与阅读都限班级成员。已保留原话，尚未创建项目规则。',
              'Who may post and who may read? Only the class example is available, with posting and reading limited to class members. Your request is saved without applying those roles.',
            ]
          : [
              '已保留原话。这里仅支持下方三个本地样例，尚未接入通用需求分析。',
              'Your request is saved. This workspace only supports the three local examples below.',
            ],
        'unsupported',
      )
    if (!p.kind) {
      return save({
        ...p,
        question: { text: s, kind, answers: {}, index: 0, given: {} },
        drafts: {},
      })
    }
    if (isInquiry(s)) {
      const describe = (lang) =>
        descriptions(kind, p.rules, lang)
          .map(([who, what, more]) => `${who} ${what}${more}`)
          .join(' ')
      return reply([describe((a, b) => a), describe((a, b) => b)], 'inquiry')
    }
    const patch = samplePatch(kind, s)
    if (!patch) {
      return reply(
        {
          music: [
            '这个界面样例支持修改预约时长和每天的次数。可以试试「每次最多 3 小时」。',
            'Try “3 hours per booking” or “2 bookings per day” in this UI study.',
          ],
          board: [
            '这个样例可以改审核方式。试试「立即公开」或「需要老师审核」。',
            'Try “immediate” or “teacher approval” in this UI study.',
          ],
          price: [
            '这个样例可以改默认折扣。试试「默认优惠 20%」。',
            'Try “20% discount” in this UI study.',
          ],
        }[kind],
        'pending',
      )
    }
    if (Object.entries(patch).every(([k, v]) => v === p.rules[k]))
      return reply(
        ['当前已经是这样了，右边可以直接试。', 'That’s the current rule. Try it on the right.'],
        'unchanged',
      )
    save(startPreview(p, { ...p.rules, ...patch }, s, d.ref))
    setPicking(false)
  }
  async function attach(e) {
    const f = e.target.files?.[0]
    if (!f) return
    e.target.value = ''
    if (f.size > 24576)
      return notify(t('请选用 24 KB 以内的文本。', 'Choose a text file under 24 KB.'))
    setDraft({ text: [text, await f.text()].filter(Boolean).join('\n') })
    inputRef.current?.focus()
  }
  const examples = [
    ['music', '我想做一个琴房预约系统。', 'Build a piano room booking system.'],
    ['board', '我想做一个轻量的班级留言板。', 'Build a lightweight class message board.'],
    ['price', '我想做一个折扣计算器。', 'Build a discount calculator.'],
  ]
  return (
    <>
      <div className="thread" ref={scroller}>
        <div className="thread-in">
          {!p.kind && !p.turns.length && !p.question && (
            <div className="welcome">
              <Brand size={34} />
              <h2>{t('想做个什么软件？', 'What would you like to build?')}</h2>
              <p>{t('从一句话开始，边试边改。', 'Start with an idea. Try it and refine it.')}</p>
            </div>
          )}
          {p.turns.map((turn, i) => {
            const current = i === latest && !p.question
            return (
              <div className="turn" key={i}>
                <div className="bubble">
                  {turn.ref && (
                    <small>
                      <Selection />
                      {turn.ref}
                    </small>
                  )}
                  {turn.text}
                </div>
                {turn.answers?.length > 0 && (
                  <details className="answer-log">
                    <summary>
                      {t('已回答', 'Answered')} {turn.answers.length} {t('个问题', 'questions')}
                    </summary>
                    {turn.answers.map(([q, a]) => (
                      <p key={q}>
                        {q}　<b>{a}</b>
                      </p>
                    ))}
                  </details>
                )}
                <div className="by">
                  <Brand size={21} />
                  <b>AISEP</b>
                </div>
                <p className="reply">{turn.reply[en ? 1 : 0]}</p>
                <TurnTrace {...{ p, t, turn }} preview={current && !!p.preview} />
                {current && p.kind && <Pending {...{ p, t, save }} />}
                {turn.v && !current && (turn.v !== p.versions.length || p.preview) && (
                  <Summary
                    p={p}
                    t={t}
                    r={p.versions[turn.v - 1]}
                    num={turn.v}
                    past
                    key={'v' + turn.v}
                  />
                )}
                {current && p.kind && (
                  <Summary
                    p={p}
                    t={t}
                    locate={locate}
                    observed={observed}
                    job={job}
                    edit={p.preview ? null : edit}
                    key={p.preview?.id || 'active'}
                  />
                )}
              </div>
            )
          })}
          {p.question && (
            <>
              <div className="bubble">{p.question.text}</div>
              <div className="by">
                <Brand size={21} />
                <b>AISEP</b>
              </div>
              {oldScope ? (
                <div className="questions">
                  <p>
                    {t(
                      '谁可以发布，谁可以看？原有问题假定了班级权限。当前仅支持班级样例。',
                      'Who may post and read? The previous question assumed class roles. Only the class example is available.',
                    )}
                  </p>
                  <button
                    className="outline"
                    onClick={() =>
                      save({
                        ...p,
                        question: null,
                        drafts: { ...p.drafts, [p.actor]: { text: p.question.text } },
                      })
                    }
                  >
                    {t('返回编辑', 'Back to editing')}
                  </button>
                </div>
              ) : (
                <Questions {...{ p, t, save, finish }} />
              )}
            </>
          )}
          {!p.kind && !p.question && (
            <div className="starters">
              <small>{t('试试这几个样例', 'Try these examples')}</small>
              {examples.map(([k, a, b]) => (
                <button
                  key={k}
                  onClick={() => {
                    setDraft({ text: en ? b : a })
                    inputRef.current.focus()
                  }}
                >
                  <KindIcon kind={k} />
                  {title({ kind: k }, t)}
                  <ArrowUp size={15} />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {!p.question && (
        <div className="compose-wrap">
          <div className="composer">
            {d.ref && (
              <div className="reference">
                <Selection size={14} />
                <span>{d.ref}</span>
                <IconButton
                  size={13}
                  as={X}
                  label={t('取消引用', 'Remove reference')}
                  onClick={() => setDraft({ ref: null })}
                />
              </div>
            )}
            <textarea
              rows={2}
              ref={inputRef}
              value={text}
              disabled={!!p.preview}
              aria-label={t('对话', 'Chat')}
              placeholder={
                p.preview
                  ? t('请先采用或放弃右侧预览', 'Apply or discard the preview first')
                  : p.kind
                    ? t('说说你想怎么改…', 'What would you like to change?')
                    : t('描述你的想法…', 'Describe your idea…')
              }
              onChange={(e) => setDraft({ text: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  send()
                }
              }}
            />
            <div className="compose-bottom">
              <input type="file" hidden ref={fileRef} onChange={attach} accept=".txt,.md" />
              <IconButton
                as={Paperclip}
                label={t('导入文本或 Markdown', 'Import text or Markdown')}
                disabled={!!p.preview}
                onClick={() => fileRef.current.click()}
              />
              {p.kind && (
                <button
                  disabled={!!p.preview}
                  className="pick-button"
                  aria-pressed={picking}
                  onClick={() => setPicking(!picking)}
                >
                  <CursorClick size={17} weight="duotone" />
                  {picking ? t('取消选择', 'Stop picking') : t('选择元素', 'Select element')}
                </button>
              )}
              <button
                className="send"
                aria-label={t('发送', 'Send')}
                onClick={send}
                disabled={!text.trim() || !!p.preview}
              >
                <ArrowUp size={18} weight="bold" />
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
