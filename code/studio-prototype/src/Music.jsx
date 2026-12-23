import React, { useState } from 'react'
import {
  PianoKeys,
  CalendarBlank,
  CalendarDots,
  CaretLeft,
  CaretRight,
  Plus,
  Clock,
  UserCircle,
  CalendarCheck,
  WarningCircle,
} from '@phosphor-icons/react'
import {
  isStaff,
  dateKey,
  time,
  week,
  records,
  activeRules,
  checkBooking,
  trial,
  uuid,
} from './business.mjs'
import { Modal, IconButton, Field, Choice, AppTitle, nameOf, colorOf } from './ui.jsx'
const hours = Array.from({ length: 14 }, (_, i) => i + 8)
const dayName = (d, en) =>
  en ? d.toLocaleDateString('en-US', { weekday: 'short' }) : '周' + '日一二三四五六'[d.getDay()]
const short = (d, en) =>
  new Date(d + 'T12:00:00').toLocaleDateString(en ? 'en-US' : 'zh-CN', {
    month: 'short',
    day: 'numeric',
    weekday: 'short',
  })
const span = (r) => `${time(r.start)} – ${time(r.end)}`
function BookDialog({ p, t, en, form, setForm, close, submit }) {
  const { hours: limit, daily } = activeRules(p),
    err = checkBooking(p, form)
  const reason = {
    role: t('请切换到学生身份。', 'Switch to a student.'),
    range: t('请选择正确的日期和结束时间。', 'Check your date and end time.'),
    duration: t(`一次最多约 ${limit} 小时，请缩短时段。`, `Choose a slot no longer than ${limit} h.`),
    overlap: t('这段时间已有预约，换个时段试试。', 'Someone has booked this slot. Try another time.'),
    daily: t(
      `当天已约满 ${daily} 次，换一天试试。`,
      `Daily limit of ${daily} reached. Try another day.`,
    ),
  }[err]
  return (
    <Modal title={t('预约琴房', 'Book piano room')} close={close} t={t}>
      <form
        className="book-fields"
        onSubmit={(e) => {
          e.preventDefault()
          if (!err) submit()
        }}
      >
        <div className="inline muted">
          <PianoKeys size={19} />
          {t('一号琴房', 'Room 1')}
          <i />
          {nameOf(p, p.actor)}
        </div>
        <Field label={t('使用日期', 'Date')}>
          <input
            type="date"
            required
            value={form.date}
            onChange={(e) => setForm({ ...form, date: e.target.value })}
          />
        </Field>
        <div className="row">
          <Field label={t('开始时间', 'Starts')}>
            <Choice
              value={form.start}
              onChange={(e) => {
                const start = +e.target.value
                setForm({ ...form, start, end: Math.min(22, start + 1) })
              }}
            >
              {hours.map((h) => (
                <option value={h} key={h}>
                  {time(h)}
                </option>
              ))}
            </Choice>
          </Field>
          <Field label={t('结束时间', 'Ends')}>
            <Choice value={form.end} onChange={(e) => setForm({ ...form, end: +e.target.value })}>
              {hours
                .map((h) => h + 1)
                .filter((h) => h > form.start)
                .map((h) => (
                  <option value={h} key={h}>
                    {time(h)}
                  </option>
                ))}
            </Choice>
          </Field>
        </div>
        {err ? (
          <div className="form-error" role="alert">
            {reason}
          </div>
        ) : (
          <div className="hint inline">
            <Clock size={16} />
            {t(
              `共 ${form.end - form.start} 小时，单次最多 ${limit} 小时`,
              `Duration ${form.end - form.start} h, up to ${limit} h per booking`,
            )}
          </div>
        )}
        <footer>
          <button type="button" className="outline" onClick={close}>
            {t('返回', 'Back')}
          </button>
          <button className="primary" disabled={!!err}>
            {t('确认预约', 'Confirm booking')}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
export function Music({ p, save, t, en, notify, run }) {
  const data = records(p),
    [offset, setOffset] = useState(0),
    [mine, setMine] = useState(false),
    [detail, setDetail] = useState(''),
    [confirm, setConfirm] = useState(false)
  const staff = isStaff(p),
    days = week(offset),
    now = dateKey(new Date()),
    rule = activeRules(p),
    selected = data.find((r) => r.id === detail)
  const active = data.filter((r) => !r.cancelled),
    own = active
      .filter((r) => r.owner === p.actor)
      .sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start)
  const month = en
    ? days[3].toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
    : `${days[3].getFullYear()} 年 ${days[3].getMonth() + 1} 月`
  const key = 'booking' + (p.preview ? 'Preview' : '') + p.actor
  const [open, setOpen] = useState(false),
    form = p[key]
  function setForm(f) {
    save({ ...p, [key]: f })
  }
  function book(date, start) {
    if (staff) return
    setForm({ date, start, end: start + 1 })
    setOpen(true)
  }
  function newBooking() {
    if (form) {
      setOpen(true)
      return
    }
    const order = [...days.map(dateKey)].sort((a, b) => Number(a < now) - Number(b < now))
    for (const date of order)
      for (const start of hours)
        if (!checkBooking(p, { date, start, end: start + 1 })) {
          book(date, start)
          return
        }
    book(order[0], 8)
  }
  async function submit() {
    if (checkBooking(p, form)) return
    if (run) {
      if (!(await run('reserve', form, key))) return
    } else save({ ...trial(p, [...data, { ...form, id: uuid(), owner: p.actor }]), [key]: null })
    setOpen(false)
    const day = new Date(form.date + 'T12:00:00')
    setOffset(Math.floor((day.getTime() - week()[0].getTime() + 3600000) / 604800000))
    notify(
      t(`已预约 ${short(form.date, en)} ${span(form)}`, `Booked ${short(form.date, en)} ${span(form)}`),
    )
  }
  async function cancel() {
    if (!selected || (!staff && p.actor !== selected.owner)) return
    if (run) {
      if (!(await run('cancel', { id: detail }))) return
    } else
      save(
        trial(
          p,
          data.map((r) => (r.id === detail ? { ...r, cancelled: true } : r)),
        ),
      )
    setDetail('')
    setConfirm(false)
    notify(t('预约已取消，时段已释放', 'Booking cancelled. Slot released.'))
  }
  const openDetail = (r) => {
    setDetail(r.id)
    setConfirm(false)
  }
  const eventName = (r) => `${short(r.date, en)} ${span(r)} · ${nameOf(p, r.owner)}`
  return (
    <div className="product schedule">
      <AppTitle icon={PianoKeys} title={t('一号琴房', 'Piano room 1')}>
        <nav className="app-tabs" aria-label={t('琴房导航', 'Room navigation')}>
          <button
            data-ref={t('预约日历', 'Calendar')}
            aria-pressed={!mine}
            onClick={() => setMine(false)}
          >
            {t('预约日历', 'Calendar')}
          </button>
          {!staff && (
            <button
              data-ref={t('我的预约', 'My bookings')}
              aria-pressed={mine}
              onClick={() => setMine(true)}
            >
              {t('我的预约', 'My bookings')}
            </button>
          )}
        </nav>
        {!staff && (
          <button className="cta" data-ref={t('预约琴房按钮', 'Book button')} onClick={newBooking}>
            <Plus size={16} weight="bold" />
            {t('预约琴房', 'Book room')}
          </button>
        )}
      </AppTitle>
      {!mine ? (
        <>
          <div className="calendar-tools">
            <h3>{month}</h3>
            <div className="inline week-nav">
              <IconButton
                label={t('上一周', 'Previous week')}
                as={CaretLeft}
                size={16}
                onClick={() => setOffset(offset - 1)}
              />
              <IconButton
                label={t('下一周', 'Next week')}
                as={CaretRight}
                size={16}
                onClick={() => setOffset(offset + 1)}
              />
              <button className="today-btn" onClick={() => setOffset(0)}>
                {t('今天', 'Today')}
              </button>
            </div>
            <span
              className="hours-label"
              title={t('开放时间 08:00 – 22:00', 'Open 08:00 – 22:00')}
              data-ref={t('单次预约时长', 'Booking duration')}
            >
              <Clock size={15} />
              {t(`单次最长 ${rule.hours} 小时`, `${rule.hours} h max`)}
            </span>
          </div>
          <div className="calendar" data-ref={t('琴房周历', 'Weekly calendar')}>
            <div className="day-head" aria-hidden="true">
              <span className="cal-corner">
                <CalendarBlank size={17} />
              </span>
              {days.map((d) => (
                <div className={dateKey(d) === now ? 'today' : ''} key={dateKey(d)}>
                  <small>{dayName(d, en)}</small>
                  <b>{d.getDate()}</b>
                </div>
              ))}
            </div>
            <div
              className="events"
              tabIndex="0"
              role="region"
              aria-label={t('预约时段，08:00 至 22:00', 'Time slots, 08:00 to 22:00')}
            >
              <div className="grid-body">
                <div className="hours">
                  {hours.map((h) => (
                    <div key={h}>{time(h)}</div>
                  ))}
                </div>
                {days.map((day) => {
                  const date = dateKey(day),
                    items = active.filter((r) => r.date === date)
                  return (
                    <div className={`day ${date === now ? 'today' : ''}`} key={date}>
                      {hours.map((start) => {
                        const busy = items.some((r) => start >= r.start && start < r.end)
                        return busy || staff ? (
                          <div key={start} className="cell" />
                        ) : (
                          <button
                            className="cell"
                            key={start}
                            data-ref={`${short(date, en)} ${time(start)}`}
                            aria-label={`${short(date, en)} ${time(start)} ${t('可预约', 'available')}`}
                            onClick={() => book(date, start)}
                          >
                            <span className="slot-hint" aria-hidden="true">
                              <Plus size={15} weight="bold" /> <time>{time(start)}</time>
                            </span>
                          </button>
                        )
                      })}
                      {items.map((r) => (
                        <button
                          key={r.id}
                          className={`event color-${colorOf(p, r.owner)} ${r.owner === p.actor ? 'my-event' : ''} ${r.end - r.start === 1 ? 'short-event' : ''}`}
                          data-ref={eventName(r)}
                          aria-label={eventName(r)}
                          style={{ '--start': r.start - 8, '--length': r.end - r.start }}
                          onClick={() => openDetail(r)}
                        >
                          <strong>
                            {nameOf(p, r.owner)}
                            {r.owner === p.actor && <span aria-hidden="true">{t('我', 'Me')}</span>}
                          </strong>
                          <small>
                            {time(r.start)}–<wbr />
                            {time(r.end)}
                          </small>
                        </button>
                      ))}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        </>
      ) : (
        <div className="booking-list">
          <h3>
            {t('我的预约', 'My bookings')}
            <small>{own.length}</small>
          </h3>
          {!own.length && (
            <div className="zero">
              {t('还没有预约，去周历选个时间吧。', 'No bookings yet. Pick a time in the calendar.')}
            </div>
          )}
          {own.map((r) => (
            <button key={r.id} data-ref={eventName(r)} onClick={() => openDetail(r)}>
              <CalendarCheck size={19} />
              <b>{short(r.date, en)}</b>
              <span>{span(r)}</span>
              <CaretRight size={16} />
            </button>
          ))}
        </div>
      )}
      {open && form && (
        <BookDialog {...{ p, t, en, form, setForm, submit }} close={() => setOpen(false)} />
      )}
      {selected && (
        <Modal
          t={t}
          title={
            confirm ? t('取消这条预约？', 'Cancel this booking?') : t('预约详情', 'Booking details')
          }
          close={() => setDetail('')}
        >
          <div className="book-info">
            <h3>
              <PianoKeys size={22} />
              {t('一号琴房', 'Piano room 1')}
            </h3>
            <span>
              <CalendarDots size={18} />
              {short(selected.date, en)}　{span(selected)}
            </span>
            <span>
              <UserCircle size={18} />
              {nameOf(p, selected.owner)}
            </span>
          </div>
          {confirm && (
            <p>
              {t(
                '取消后，其他学生就可以预约这个时段。',
                'Other students can book the slot once it is released.',
              )}
            </p>
          )}
          <footer>
            <button className="outline" onClick={() => setDetail('')}>
              {t('返回', 'Back')}
            </button>
            {(staff || selected.owner === p.actor) && (
              <button className="danger" onClick={() => (confirm ? cancel() : setConfirm(true))}>
                {confirm ? t('确认取消', 'Release slot') : t('取消预约', 'Cancel booking')}
              </button>
            )}
          </footer>
        </Modal>
      )}
    </div>
  )
}
