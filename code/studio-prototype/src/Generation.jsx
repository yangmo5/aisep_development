import React, { useState, useEffect } from 'react'
import {
  ArrowUpRight,
  Check,
  CheckCircle,
  CaretRight,
  Code,
  CodeBlock,
  DownloadSimple,
  FileCode,
  FileText,
  FolderOpen,
  Package,
  WarningCircle,
  SpinnerGap,
  Play,
  Clock,
  Checks,
  StopCircle,
  UserPlus,
  Copy,
} from '@phosphor-icons/react'
import { Choice, Field, IconButton, KindIcon, Modal, Diff } from './ui.jsx'
import { Summary } from './Conversation.jsx'
import { DeliveryPlan } from './DeliveryPlan.jsx'
import { Pending } from './Activity.jsx'
import { pendingChanges } from './intake.mjs'
import { title, descriptions } from './model.mjs'
import { building, endpoint, request } from './useReleases.js'
import './generation.css'

const seconds = (ms) => `${(Math.max(0, ms) / 1000).toFixed(1)} s`
const count = (job) => job.checks?.reduce((n, item) => n + item.steps, 0)
const openApp = (url) => window.open(url, '_blank', 'noopener,noreferrer')
const saveSummary = (p, t) => {
  const data = {
    project: title(p, t),
    version: p.versions.length,
    unresolved: pendingChanges(p).map((item) => item.text),
    business: descriptions(p.kind, p.rules, t),
    rules: p.rules,
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
  )
  a.download = `${title(p, t)}-V${p.versions.length}.json`
  a.click()
  URL.revokeObjectURL(a.href)
}
const problem = (code, t) =>
  ({
    PENDING: t('请先处理尚未落实的要求。', 'Resolve the outstanding requests first.'),
    ACCOUNT: t(
      '账号可用中英文、数字、下划线、点和短横线。密码至少 8 位。',
      'Use letters, digits, dots, underscores or dashes. At least 8 characters for the password.',
    ),
    DUPLICATE: t('账号已存在，请换一个名称。', 'That account already exists. Use another name.'),
    NOT_FOUND: t('本机找不到这个版本。请重新生成。', 'This version is missing. Generate it again.'),
    SNAPSHOT: t(
      '请回到试用，检查当前版本的规则。',
      'Return to the trial and check the current version.',
    ),
    BUSY: t('正在处理上一次操作，请稍后再试。', 'Another operation is in progress. Retry shortly.'),
    STORAGE: t(
      '浏览器空间不足，刷新前请下载工程。',
      'Storage is full. Download this project before reloading.',
    ),
  })[code] ||
  t(
    '本机生成服务暂时不可用。请从本机工作台重试。',
    'Local build service unavailable. Retry in the local workspace.',
  )

export function GenerationDialog({ modal, p, t, close, release, notify }) {
  const { job, busy, act } = release
  const [err, setErr] = useState('')
  const review = modal === 'review',
    blocked = review && pendingChanges(p).length > 0,
    adding = modal === 'account',
    stop = modal === 'stop',
    spec = job?.spec
  const account = adding || (!review && !stop && spec?.kind !== 'price' && !job?.hasAccounts)
  const heading = review
    ? t('生成应用', 'Generate app')
    : adding
      ? t('添加账号', 'Add account')
      : stop
        ? t('停止运行？', 'Stop application?')
        : job?.hasAccounts
          ? t('启动应用', 'Start app')
          : t('部署到本机', 'Deploy locally')
  async function submit(e) {
    e.preventDefault()
    if (blocked) return
    setErr('')
    const body = Object.fromEntries(new FormData(e.currentTarget))
    try {
      if (await act(review ? 'build' : modal, body)) {
        if (!review && !adding) release.show('overview')
        if (adding) notify(t('已添加账号，可以登录应用。', 'Account created. You can now sign in.'))
        close()
      }
    } catch (e) {
      setErr(problem(e.message, t))
    }
  }
  if (!review && !job) return null
  return (
    <Modal title={heading} t={t} close={() => !busy && close()}>
      <form className="generation-form" onSubmit={submit}>
        <div className="review-title">
          <KindIcon size={22} kind={p.kind} />
          {review ? title(p, t) : spec.title}
          <small>V{review ? p.versions.length : spec.number}</small>
        </div>
        {review ? (
          <>
            <Pending p={p} t={t} />
            <Summary t={t} p={p} compact job={release.matches ? job : null} />
            <DeliveryPlan
              spec={{ kind: p.kind, rules: p.rules, number: p.versions.length }}
              t={t}
            />
            <p>
              {t(
                '生成代码后会自动检查。试用记录和身份留在工作台。',
                'Generate and check this version. Trial records and identities stay here.',
              )}
            </p>
            {release.versions.some((v) => v.number < p.versions.length) && (
              <p>
                {t(
                  '新版单独生成，旧版应用和数据会保留。',
                  'This creates a separate app and keeps the previous version and its data.',
                )}
              </p>
            )}
          </>
        ) : stop ? (
          <p>
            {t(
              '本机地址将停止访问。下次启动时会保留这个版本的数据。',
              'The local address will close. This version’s saved data will be kept.',
            )}
          </p>
        ) : (
          <>
            <p>
              {adding
                ? t('新账号可登录这一版应用。', 'This account can sign in to this version.')
                : account
                  ? t(
                      '仅在这台电脑上运行。先创建第一个登录账号。',
                      'Runs on this computer. Create the first account.',
                    )
                  : spec.kind === 'price'
                    ? t(
                        '仅在这台电脑上运行。报价不会保存。',
                        'Runs on this computer. Quotes are not stored.',
                      )
                    : t(
                        '将使用这个版本已有的账号和数据。',
                        'Uses the accounts and data from this version.',
                      )}
            </p>
            {account && (
              <div className="edit-fields">
                <Field label={t('账号', 'Username')}>
                  <input required name="login" autoComplete="off" maxLength={32} />
                </Field>
                <Field label={t('身份', 'Role')}>
                  <Choice name="role">
                    <option value="student">{t('学生', 'Student')}</option>
                    <option value={spec.kind === 'board' ? 'teacher' : 'staff'}>
                      {spec.kind === 'board' ? t('老师', 'Teacher') : t('教务', 'Staff')}
                    </option>
                  </Choice>
                </Field>
                <Field label={t('密码', 'Password')}>
                  <input
                    required
                    name="password"
                    type="password"
                    autoComplete="new-password"
                    minLength={8}
                    maxLength={128}
                    placeholder={t('至少 8 位', 'At least 8 characters')}
                  />
                </Field>
              </div>
            )}
          </>
        )}
        {err && (
          <div className="form-error" role="alert">
            {err}
          </div>
        )}
        <footer>
          {review && (
            <IconButton
              as={DownloadSimple}
              label={t('导出项目理解', 'Export summary')}
              disabled={busy}
              onClick={() => saveSummary(p, t)}
            />
          )}
          <button type="button" className="outline" onClick={close} disabled={busy}>
            {review ? t('返回试用', 'Back to trial') : t('取消', 'Cancel')}
          </button>
          <button className={stop ? 'danger' : 'primary'} disabled={busy || blocked}>
            {busy ? <SpinnerGap className="spin" /> : review ? <Code size={17} /> : null}
            {review
              ? t('确认生成', 'Generate code')
              : stop
                ? t('停止运行', 'Stop')
                : adding
                  ? t('添加账号', 'Add account')
                  : job?.hasAccounts
                    ? t('启动应用', 'Start app')
                    : t('确认部署', 'Deploy')}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
export function ReleaseAction({ release: r, dialog, t }) {
  const { job, open, matches } = r
  const onVersion = open || matches,
    ready = onVersion && job?.stage === 'ready',
    inFlight = onVersion && building(job)
  if (open && inFlight)
    return (
      <span className="running-label">
        <SpinnerGap size={16} className="spin" />
        {t('生成中', 'Building')}
      </span>
    )
  if (open && !matches && !ready)
    return (
      <button className="outline" onClick={r.back}>
        {t('当前版本', 'Current version')}
      </button>
    )
  const label = ready
    ? job.url
      ? t('打开应用', 'Open app')
      : job.hasAccounts
        ? t('启动应用', 'Start app')
        : t('部署应用', 'Deploy app')
    : inFlight
      ? t('查看进度', 'View progress')
      : matches
        ? t('重新生成', 'Retry build')
        : t('生成应用', 'Generate app')
  function action() {
    if (ready && job.url) return openApp(job.url)
    if (inFlight) return r.show('overview')
    dialog(ready ? 'deploy' : 'review')
  }
  return (
    <button
      className="primary generate"
      disabled={r.busy || (!!r.id && !job && !r.error)}
      onClick={action}
    >
      {label}
      {ready && !job.url ? (
        <Play size={14} weight="fill" />
      ) : (
        <ArrowUpRight size={16} weight="bold" />
      )}
    </button>
  )
}
const steps = (t) => [
  ['generate', Code, t('生成应用代码', 'Generate code')],
  ['verify', Checks, t('检查业务规则', 'Check business rules')],
  ['package', Package, t('打包应用', 'Package app')],
]
const testName = (id, t) =>
  ({
    student_post: t('学生发帖、审核与删除权限', 'Student posts, approval and deletion'),
    teacher_post: t('老师发帖后的可见范围', 'Visibility of teacher posts'),
    class_only: t('班外人员不能发布留言', 'Non-members cannot post'),
    shared_schedule: t('时段冲突与代为取消', 'Time conflicts and staff cancellation'),
    duration_limit: t('单次时长与本人取消', 'Duration and cancellation by owner'),
    daily_limit: t('每日预约次数与相邻时段', 'Daily limit and adjacent slots'),
    access: t('账号登录、身份权限与退出', 'Sign-in, access and sign-out'),
    discount: t('折后金额、门槛与舍入', 'Totals, thresholds and rounding'),
    input: t('空值、数量与折扣范围', 'Empty inputs, quantity and discount bounds'),
    open: t('应用首页响应', 'Home page response'),
  })[id] || id
function Overview({ job, t, show, dialog }) {
  const pending = building(job),
    failed = job.stage === 'failed',
    [now, tick] = useState(Date.now)
  useEffect(() => {
    if (pending) {
      const timer = setInterval(() => tick(Date.now()), 200)
      return () => clearInterval(timer)
    }
  }, [pending])
  const items = steps(t),
    active = items.findIndex(([key]) => key === (job.failedAt || job.stage)),
    ready = job.stage === 'ready'
  const heading = job.url
    ? t('应用正在本机运行', 'Running on this computer')
    : ready
      ? t('应用已生成', 'Your app is ready')
      : failed
        ? t('生成未完成', 'Build incomplete')
        : active === 0
          ? t('正在生成代码', 'Generating code')
          : active === 1
            ? t('正在检查业务规则', 'Checking business rules')
            : t('正在打包应用', 'Packaging the app')
  return (
    <section className="delivery-overview">
      <div className={'delivery-hero ' + (failed ? 'issue' : pending ? 'in-progress' : '')}>
        <span className="app-tile">
          <KindIcon kind={job.spec.kind} size={35} />
          {pending ? (
            <SpinnerGap size={21} className="spin" />
          ) : failed ? (
            <WarningCircle size={23} weight="fill" />
          ) : (
            <CheckCircle size={23} weight="fill" />
          )}
        </span>
        <h2 aria-live="polite">{heading}</h2>
        <p>
          {job.spec.title}
          <i />V{job.spec.number}
          <i />
          <Clock size={14} />
          {seconds((pending ? now : job.updated) - job.started)}
        </p>
      </div>
      <DeliveryPlan spec={job.spec} job={job} t={t} />
      {job.url && (
        <div className="local-app">
          <span />
          <button onClick={() => openApp(job.url)}>
            {job.url}
            <ArrowUpRight size={15} />
          </button>
          {job.spec.kind !== 'price' && (
            <button className="quiet" onClick={() => dialog('account')}>
              <UserPlus size={16} />
              {t('添加账号', 'Add account')}
            </button>
          )}
          <IconButton
            as={StopCircle}
            onClick={() => dialog('stop')}
            label={t('停止运行', 'Stop application')}
          />
        </div>
      )}
      <div className="build-list">
        {items.map(([key, Icon, label], idx) => {
          const done = ready || idx < active,
            on = idx === active
          const action =
            key === 'generate' && job.files
              ? 'source'
              : key === 'verify' && job.checks
                ? 'checks'
                : ''
          const inside = (
            <>
              <Icon size={19} />
              <span>{label}</span>
              {done && key === 'verify' && (
                <em>
                  {t(
                    `${job.checks.length} 场景 · ${count(job)} 步`,
                    `${job.checks.length} scenarios · ${count(job)} steps`,
                  )}
                </em>
              )}
              <small>
                {done
                  ? seconds(job.timings[key])
                  : on && failed
                    ? t('未完成', 'Failed')
                    : on
                      ? t('进行中', 'Working')
                      : t('等待中', 'Waiting')}
              </small>
              {done ? (
                <CheckCircle size={18} className="pass" weight="fill" />
              ) : on && failed ? (
                <WarningCircle size={19} className="fail" />
              ) : on ? (
                <SpinnerGap size={18} className="spin" />
              ) : (
                <span className="todo" />
              )}
              {action ? <CaretRight size={14} /> : <i />}
            </>
          )
          return action ? (
            <button key={key} onClick={() => show(action)}>
              {inside}
            </button>
          ) : (
            <div key={key} className={done || on ? '' : 'waiting'}>
              {inside}
            </div>
          )
        })}
      </div>
      {failed && (
        <p className="form-error" role="alert">
          {job.error === 'INTERRUPTED'
            ? t('本机服务已重启，请重新生成。', 'Local service restarted. Generate again.')
            : t(
                '请检查本版规则后重新生成，之前的应用仍然保留。',
                'Review this version and retry. Earlier apps are preserved.',
              )}{' '}
          {job.reason}
        </p>
      )}
      {ready && (
        <div className="download-row">
          <a href={endpoint + job.id + '/download'} download>
            <DownloadSimple size={17} />
            {t('下载工程', 'Download project')}
            <small>ZIP · {Math.ceil(job.size / 1024)} KB</small>
          </a>
        </div>
      )}
    </section>
  )
}
function outcome(id, r, t) {
  switch (id) {
    case 'student_post':
      return r.review
        ? t(
            '作者能先看自己的留言，另一位同学在老师通过后才看得到。',
            'The author sees their post first. Another student sees it only after approval.',
          )
        : t(
            '其他同学立即可见，只有作者能删除。',
            'Other students see the post immediately. Only its author can delete it.',
          )
    case 'teacher_post':
      return r.review === true
        ? t(
            '老师新发的留言也要审核，其他同学暂时看不到。',
            'A new teacher post stays hidden from classmates until approved.',
          )
        : t('老师发布后，其他同学立即可见。', 'Classmates see new teacher posts immediately.')
    case 'class_only':
      return t(
        '班外人员尝试发帖时，留言没有写入。',
        'A post from a non-member was rejected without saving it.',
      )
    case 'shared_schedule':
      return t(
        '同一时段不能重复预约。其他学生不能取消，教务可以。',
        'Double booking is blocked. Staff can cancel another student’s slot.',
      )
    case 'duration_limit':
      return t(
        `预约 ${r.hours} 小时成功，超过上限被拒绝。`,
        `A ${r.hours} h booking was accepted and a longer one was rejected.`,
      )
    case 'daily_limit':
      return r.daily === 14
        ? t('当天 14 个时段可连续预约。', 'The same person can book all 14 consecutive slots.')
        : t(
            `同一人当天第 ${r.daily + 1} 次预约被拒绝。`,
            `A new booking was rejected after ${r.daily} on the same day.`,
          )
    case 'access':
      return t(
        '逐个角色核对可用操作，退出后无法读取账号。',
        'Checked each role’s actions and access after sign-out.',
      )
    case 'discount':
      return r.threshold
        ? t(
            `核对了原价低于 ${r.threshold} 元、刚好达标和折后再减 ${r.rebate} 元的结果。`,
            `Checked below and at ¥${r.threshold} and the extra ¥${r.rebate} reduction.`,
          )
        : t(
            `核对了默认优惠 ${r.rate}%、全额优惠和分位舍入。`,
            `Checked ${r.rate}% off, full discount and rounding to cents.`,
          )
    case 'input':
      return t(
        '空价格、数量为零和超过 100% 的折扣都不会给出报价。',
        'No quotes for a blank price, zero quantity or a discount over 100%.',
      )
    case 'open':
      return t('启动本机服务后，首页正常返回。', 'The local app served its home page.')
  }
}
function CheckResults({ job, t, show }) {
  if (!job.checks)
    return (
      <div className="zero">
        {t('检查结果会在完成后显示', 'Results appear after verification.')}
      </div>
    )
  return (
    <section className="release-checks">
      <h2>
        <CheckCircle weight="fill" size={25} />
        {t(
          `生成包检查通过 · ${job.checks.length} 个场景，${count(job)} 步`,
          `App checks passed · ${job.checks.length} scenarios, ${count(job)} steps`,
        )}
      </h2>
      <p>
        {job.spec.kind === 'price'
          ? t(
              '在生成包内检查计算结果与首页响应。',
              'Checked totals and page response in the generated app.',
            )
          : t(
              '在独立测试库里运行生成的应用，逐步核对每个角色的操作结果。',
              'Checked each role in the generated app with an isolated test database.',
            )}
      </p>
      {job.checks.map((item) => (
        <div className="check-line" key={item.id}>
          <Check size={16} weight="bold" />
          <span>
            {testName(item.id, t)}
            <small>{outcome(item.id, job.spec.rules, t)}</small>
          </span>
          <small>
            {item.steps} / {item.steps}
          </small>
        </div>
      ))}
      <button className="outline" onClick={() => show('source')}>
        <FileCode size={17} />
        {t('查看检查代码', 'View test code')}
      </button>
    </section>
  )
}
function CodePanel({ job, p, t, initialFile, notify }) {
  const [file, setFile] = useState(initialFile || job.files[0]),
    [code, setCode] = useState(null),
    [failure, fail] = useState('')
  const prev = p.versions[job.spec.number - 2]
  useEffect(() => {
    let stale = false
    setCode(null)
    fail('')
    request(job.id + '/source?file=' + encodeURIComponent(file))
      .then((r) => {
        if (!stale) setCode(r.text)
      })
      .catch((e) => {
        if (!stale) fail(e.message)
      })
    return () => {
      stale = true
    }
  }, [file, job.id])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      notify(t('已复制代码', 'Code copied'))
    } catch {
      notify(t('请选中代码手动复制', 'Select the code to copy it manually'))
    }
  }
  return (
    <div className="source-pane">
      <aside>
        <h3>
          <FolderOpen size={17} />
          {t('工程文件', 'Project files')}
        </h3>
        {job.files.map((path) => {
          const I = path.endsWith('md') ? FileText : FileCode
          return (
            <button
              key={path}
              title={path}
              aria-pressed={file === path}
              onClick={() => setFile(path)}
            >
              <I size={16} />
              <span>{path}</span>
            </button>
          )
        })}
      </aside>
      <div className="source-view">
        <div className="file-title">
          <CodeBlock size={17} />
          {file}
          <IconButton
            as={Copy}
            size={16}
            disabled={!code}
            label={t('复制代码', 'Copy code')}
            onClick={copy}
          />
        </div>
        {file === 'src/rules.mjs' && prev && (
          <div className="code-changes">
            <small>
              V{job.spec.number - 1} → V{job.spec.number}
            </small>
            <Diff {...{ p, t, from: prev, to: job.spec.rules }} />
          </div>
        )}
        {failure ? (
          <p className="form-error">{problem(failure, t)}</p>
        ) : code !== null ? (
          <pre key={file} tabIndex={0} aria-label={t('文件内容', 'File contents')}>
            <code>
              {code
                .trimEnd()
                .split('\n')
                .map((line, i) => (
                  <span key={i} data-n={i + 1}>
                    {line
                      .split(
                        /(\/\/.*|"[^"\n]*"|'[^'\n]*'|\b(?:const|let|return|import|from|function|export|true|false|async|await|if|else|\d+)\b)/g,
                      )
                      .map((v, n) =>
                        n % 2 ? (
                          <b
                            key={n}
                            className={
                              v.startsWith('//')
                                ? 'comment'
                                : /^['"]/.test(v)
                                  ? 'str'
                                  : /^\d/.test(v)
                                    ? 'num'
                                    : ''
                            }
                          >
                            {v}
                          </b>
                        ) : (
                          v
                        ),
                      )}
                    {'\n'}
                  </span>
                ))}
            </code>
          </pre>
        ) : (
          <div className="zero">
            <SpinnerGap className="spin" />
          </div>
        )}
      </div>
    </div>
  )
}
export function GenerationPanel({ release: r, p, t, dialog, notify }) {
  const { job, panel, show, versions, choose } = r
  const [initialFile, initial] = useState('')
  const setPanel = (key) => {
    initial(key === 'source' && panel === 'checks' ? 'tests/acceptance.mjs' : '')
    show(key)
  }
  return (
    <div className="delivery">
      <nav>
        {[
          ['overview', Package, t('应用', 'Application')],
          ['source', Code, t('源代码', 'Source')],
          ['checks', Checks, t('检查', 'Checks')],
        ].map(([key, Icon, label]) => (
          <button
            key={key}
            aria-pressed={panel === key}
            disabled={key === 'source' ? !job?.files : key === 'checks' ? !job?.checks : false}
            onClick={() => setPanel(key)}
          >
            <Icon size={17} />
            {label}
          </button>
        ))}
        {versions.length > 1 ? (
          <Choice
            aria-label={t('工程版本', 'Build version')}
            value={r.id}
            onChange={(e) => choose(e.target.value)}
          >
            {versions.map((v) => (
              <option key={v.id} value={v.id}>
                V{v.number}
                {v.number === p.versions.length && !pendingChanges(p).length
                  ? t(' · 当前', ' · current')
                  : ''}
              </option>
            ))}
          </Choice>
        ) : (
          <small>V{versions[0]?.number}</small>
        )}
      </nav>
      {r.error && (
        <div className="form-error" role="alert">
          {problem(r.error, t)}
        </div>
      )}
      {job && !r.matches && (
        <div className="past-release">
          {pendingChanges(p).length
            ? t(
                `正在查看已生成的 V${job.spec.number}，尚未包含待处理要求。`,
                `Build V${job.spec.number} does not include unresolved requests.`,
              )
            : t(
                `正在查看历史工程 V${job.spec.number}，当前试用为 V${p.versions.length}。`,
                `Viewing build V${job.spec.number}. The trial is V${p.versions.length}.`,
              )}
        </div>
      )}
      {!job ? (
        !r.error && (
          <div className="zero">
            <SpinnerGap className="spin" />
          </div>
        )
      ) : panel === 'source' && job.files ? (
        <CodePanel key={job.id} {...{ p, t, job, initialFile, notify }} />
      ) : panel === 'checks' ? (
        <CheckResults {...{ job, t, show: setPanel }} />
      ) : (
        <Overview {...{ job, t, show: setPanel, dialog }} />
      )}
    </div>
  )
}
