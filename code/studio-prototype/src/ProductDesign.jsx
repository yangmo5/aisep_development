import React from 'react'
import { CaretRight } from '@phosphor-icons/react'
import { EvidenceDisclosure, EvidenceList } from './RequestEvidence.jsx'

function inline(text) {
  return text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/u).map((part, i) => {
    if (i % 2 === 0) return part
    if (part.startsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>
    return <code key={i}>{part.slice(1, -1)}</code>
  })
}

// Only common Markdown formatting produces elements. HTML, links and image
// syntax stay as text, including inside fenced code and inline formatting.
function Markdown({ text }) {
  const blocks = []
  let current
  let fence
  for (const line of text.split(/\r\n?|\n/u)) {
    if (fence) {
      if (line.trim() === fence) {
        current = null
        fence = null
      } else {
        current.lines.push(line)
      }
      continue
    }
    const marker = /^\s*(`{3,}|~{3,})[^`~]*$/u.exec(line)
    if (marker) {
      fence = marker[1]
      current = { tag: 'pre', lines: [] }
      blocks.push(current)
      continue
    }
    if (!line.trim()) {
      current = null
      continue
    }
    const heading = /^\s*#{1,6}\s+(.+)$/u.exec(line)
    const bullet = /^\s*[-+*]\s+(.+)$/u.exec(line)
    const ordinal = /^\s*(\d{1,9})[.)]\s+(.+)$/u.exec(line)
    const tag = heading ? 'h5' : bullet ? 'ul' : ordinal ? 'ol' : 'p'
    if (current?.tag !== tag || heading) {
      current = { tag, lines: [], start: ordinal && Number(ordinal[1]) }
      blocks.push(current)
    }
    current.lines.push(heading?.[1] ?? bullet?.[1] ?? ordinal?.[2] ?? line)
  }

  return (
    <div className="ki-markdown">
      {blocks.map(({ tag: Tag, lines, start }, i) => {
        if (Tag === 'pre') {
          return (
            <pre key={i}><code>{lines.join('\n')}</code></pre>
          )
        }
        if (Tag === 'ul' || Tag === 'ol') {
          return (
            <Tag key={i} start={start ?? undefined}>
              {lines.map((line, j) => <li key={j}>{inline(line)}</li>)}
            </Tag>
          )
        }
        return <Tag key={i}>{inline(lines.join('\n'))}</Tag>
      })}
    </div>
  )
}

export function ProductDesign({ productDraft, brief, removed, t }) {
  const caret = <CaretRight size={13} className="ki-chevron" aria-hidden="true" />
  const retained = brief && brief === productDraft
  return (
    <div className="ki-brief ki-design">
      {productDraft && (
        <details>
          <summary>
            {caret}
            <strong>{t('自由产品草案', 'Free-form product draft')}</strong>
            <small>{t('AI 草案 · 未经确认', 'AI draft · Unconfirmed')}</small>
          </summary>
          <div className="ki-design-body"><Markdown text={productDraft} /></div>
        </details>
      )}
      {(brief || removed.length > 0) && (
        <details>
          <summary>
            {caret}
            <strong>{t('产品设计复核', 'Design review')}</strong>
            {removed.length > 0 && (
              <small>{t(`${removed.length} 项未采用`, `${removed.length} excluded`)}</small>
            )}
          </summary>
          <div className="ki-design-body">
            {retained ? (
              <p>{t('保留原草案作为设计建议。', 'The draft was retained as the design suggestion.')}</p>
            ) : brief && (
              <>
                <strong>{t('保留的设计建议', 'Retained suggestions')}</strong>
                <Markdown text={brief} />
              </>
            )}
            {removed.length > 0 && (
              <div className="ki-design-removed">
                <strong>{t('未采用的想法', 'Excluded ideas')}</strong>
                <ul>{removed.map((item, i) => <li key={i}>{item}</li>)}</ul>
              </div>
            )}
          </div>
        </details>
      )}
    </div>
  )
}

export function DesignGuidance({ suggestions, review, children, t }) {
  const fields = new Map()
  for (const [label, value] of [
    [t('页面重心', 'Primary focus'), review?.focus],
    [t('主要操作', 'Primary action'), review?.action],
    [t('操作反馈', 'Feedback'), review?.feedback],
    [t('视觉调性', 'Visual tone'), review?.mood],
  ]) {
    if (value) fields.set(value, [...(fields.get(value) ?? []), label])
  }
  const practices = review?.practices.filter((item) => !fields.has(item)) ?? []
  const ideas = suggestions?.filter((item) => !fields.has(item) && !practices.includes(item)) ?? []
  if (!ideas.length && !fields.size && !practices.length && !children) return null
  return (
    <EvidenceDisclosure label={t('设计建议', 'Design suggestions')}>
      {ideas.length > 0 && <EvidenceList items={ideas} />}
      {fields.size > 0 && (
        <dl className="ki-design-guidance">
          {[...fields].map(([value, labels]) => (
            <div key={value}>
              <dt>{labels.join(' / ')}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {practices.length > 0 && (
        <div className="ki-evidence-group">
          <b>{t('界面实践', 'UI practices')}</b>
          <EvidenceList items={practices} />
        </div>
      )}
      {children}
    </EvidenceDisclosure>
  )
}

// Translate only known host messages. Project-specific details stay verbatim.
const layoutMessages = new Map([
  ['使用隔离的 Chrome 页面和合成记录，嵌入尺寸模拟 Studio 中 iframe 的可用空间。', 'An isolated Chrome page used synthetic records. Embedded sizes simulate the space available in Studio.'],
  ['观察初始化和调整尺寸后的界面，指针检查限于当前视口内的采样点。', 'Checks ran after loading and resizing. Pointer tests sampled visible points only.'],
  ['滚动后、交互后出现的界面和完整键盘流程需要另行走查。', 'Screens after scrolling or interaction and the full keyboard flow need a separate review.'],
  ['在等待上限内未稳定，以下是当时的布局快照。', 'The page did not settle in time. Only a snapshot was captured.'],
  ['达到检查数量上限，结果仅包含部分元素或问题。', 'The inspection limit was reached. Only some elements or issues were recorded.'],
  ['未能完成布局测量。', 'Layout measurement could not be completed.'],
  ['未提供完整的桌面测量。', 'Complete desktop measurements were unavailable.'],
  ['让页面容器和列随可用宽度收缩或换行。宽表格和图形可放在局部横向滚动区。', 'Allow columns and containers to shrink or wrap. Scroll wide tables and charts within their own area.'],
  ['让裁切容器或控件随可用空间调整大小，必要时换行或在容器内提供滚动。', 'Resize the container or control to fit. Allow wrapping or scrolling inside the container.'],
  ['调整覆盖元素的位置或层叠顺序，给控件留出可点击区域。', 'Move or reorder overlapping elements so the control can be clicked.'],
  ['扩大控件实际可点击的区域。', 'Increase the clickable area of the control.'],
])
export function measurementText(text, t) {
  if (typeof text !== 'string') return ''
  const [prefix = ''] = text.match(/^\d+×\d+\s+/u) ?? []
  const rest = text.slice(prefix.length)
  return prefix + t(rest, layoutMessages.get(rest) ?? rest)
}
export function findingText(text, t) {
  if (typeof text !== 'string') return ''
  const names = {
    'page-horizontal-overflow': t('页面横向溢出', 'Horizontal overflow'),
    'control-clipped': t('控件被裁切', 'Clipped control'),
    'control-obscured': t('控件被遮挡', 'Obscured control'),
    'control-small-target': t('点击区域过小', 'Small click target'),
  }
  const [code, ...details] = text.split(' · ')
  if (!Object.hasOwn(names, code)) return text
  return [names[code], ...details.map((note) => measurementText(note, t))].join(' · ')
}

// The host prefixes incomplete checks with the viewport size. Scope notes
// describe the whole run, so they do not invalidate otherwise complete sizes.
export function layoutSummary(review) {
  if (!review?.sizes.length && !review?.limitations.length) return null
  const { sizes, limitations } = review
  const groups = new Map()
  const incomplete = limitations.some((line) => /^\d+×\d+ /u.test(line))
  let measured = 0
  for (const { width, height, issues } of sizes) {
    const limited = limitations.some((line) => line.startsWith(`${width}×${height} `))
    if (issues && !limited) measured++
    const key = JSON.stringify([limited, issues])
    if (!groups.has(key)) groups.set(key, { dimensions: [], limited, issues })
    groups.get(key).dimensions.push(`${width} × ${height} px`)
  }
  return {
    count: sizes.length,
    issues: new Set(sizes.flatMap((size) => size.issues ?? [])).size,
    incomplete: incomplete || measured < sizes.length || !measured,
    measured,
    groups: [...groups.values()],
    limitations,
  }
}

export function VisualMeasurements({ layout, t }) {
  const { count: total, issues, limitations, groups } = layout
  const count = total
    ? t(`${total} 个尺寸`, `${total} ${total === 1 ? 'size' : 'sizes'}`)
    : t('无尺寸结果', 'No size results')
  const findings = issues ? t(`${issues} 项问题`, `${issues} ${issues === 1 ? 'issue' : 'issues'}`) : ''
  const scope = total && limitations.length ? t('含限制说明', 'With limitations') : ''
  return (
    <EvidenceDisclosure
      label={t(total ? '桌面尺寸实测' : '桌面布局测量', 'Layout measurements')}
      summary={[count, findings, scope].filter(Boolean).join(' · ')}
    >
      {groups.length > 0 && (
        <ul className="ki-evidence-items">
          {groups.map(({ dimensions, issues, limited }) => (
            <li key={dimensions[0]}>
              <div className="ki-evidence-line">
                <b>{dimensions.join(t('、', ', '))}</b>
                {limited ? (
                  <small className="ki-warning">{t('测量受限', 'Limited measurement')}</small>
                ) : !issues?.length && (
                  <small>{issues
                    ? t('未记录到界面问题', 'No layout issues recorded')
                    : t('问题明细未记录', 'Issue details unavailable')}</small>
                )}
              </div>
              {!!issues?.length && <EvidenceList items={issues.map((text) => findingText(text, t))} />}
            </li>
          ))}
        </ul>
      )}
      {limitations.length > 0 && (
        <div className="ki-evidence-group">
          <b>{t('测量范围与限制', 'Scope and limitations')}</b>
          <EvidenceList items={limitations.map((line) => measurementText(line, t))} />
        </div>
      )}
    </EvidenceDisclosure>
  )
}
