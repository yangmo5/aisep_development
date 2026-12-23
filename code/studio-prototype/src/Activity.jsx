import React from 'react'
import { WarningCircle } from '@phosphor-icons/react'
import { pendingChanges, withdrawChange } from './intake.mjs'
import { isSample } from './rule-view.mjs'

export function Pending({ p, t, save }) {
  const open = pendingChanges(p)
  if (!open.length) return null
  return (
    <section className="pending-changes" role="status">
      <b>
        <WarningCircle size={16} />
        {t('有要求尚未落实，暂不能生成', 'Unresolved requests block generation')}
      </b>
      <p>
        {t(
          `右侧仍可试用${p.preview ? '预览版' : ` V${p.versions.length}`}。以下要求未包含在内。`,
          `You can still try ${p.preview ? 'the preview' : `V${p.versions.length}`}. It does not cover the following.`,
        )}
      </p>
      {open.map(({ index, text, scope }) => (
        <div key={index}>
          {scope && (
            <p>
              {t(
                '这句话未指定班级成员，旧样例却采用了班级权限。',
                'The saved example assumed class roles without asking.',
              )}
            </p>
          )}
          <q>{text}</q>
          {save && !p.preview && (
            <button type="button" onClick={() => save(withdrawChange(p, index))}>
              {scope
                ? t('明确沿用班级样例', 'Keep the class example')
                : t('撤回这条要求', 'Withdraw this request')}
            </button>
          )}
        </div>
      ))}
    </section>
  )
}
export function TurnTrace({ p, turn, t, preview }) {
  const sample = isSample(p.kind, turn),
    count = turn.answers?.length || 0
  const label =
    turn.status === 'withdrawn'
      ? t('已撤回待处理项', 'Request withdrawn')
      : turn.status === 'pending'
        ? t('尚未落实', 'Unresolved')
        : turn.status === 'inquiry'
          ? t('仅查看规则', 'Rules only')
          : turn.status === 'discarded'
            ? t('已放弃预览', 'Preview discarded')
            : preview
              ? t('改动预览', 'Preview')
              : turn.v
                ? `V${turn.v}`
                : t('原话已保留', 'Request saved')
  return (
    <details className="turn-trace">
      <summary>
        {sample ? t('样例说明', 'Example') : t('本地处理', 'Local activity')} · {label}
      </summary>
      <p>
        {sample
          ? t('预置样例，展示当时的原话与规则。', 'This example includes a sample brief and rules.')
          : turn.edit
            ? t('从规则编辑器读取改动。', 'Read changes from the rule editor.')
            : t(
                '对照本地样例支持的选项，未调用模型。',
                'Compared with supported example settings. No model call.',
              )}
      </p>
      {count > 0 && <p>{t(`已保存 ${count} 条回答。`, `${count} answers saved.`)}</p>}
      {turn.v && <p>{t(`可展开查看 V${turn.v} 的规则。`, `Rules recorded for V${turn.v}.`)}</p>}
      {preview && (
        <p>
          {t(
            '只在试用副本中预览，工作版尚未改变。',
            'The working version is unchanged while you preview the trial copy.',
          )}
        </p>
      )}
    </details>
  )
}
