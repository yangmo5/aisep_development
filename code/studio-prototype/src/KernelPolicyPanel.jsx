import React, { useEffect, useState } from 'react'
import { ArrowClockwise, Check, FloppyDisk, SlidersHorizontal } from '@phosphor-icons/react'
import { api } from './kernel-client.mjs'
import './kernel-policy-panel.css'

const EFFORT_OPTIONS = ['off', 'low', 'high', 'max']

function PolicySwitch({ checked, onChange, label }) {
  return (
    <div className="kp-switch-row" onClick={() => onChange(!checked)}>
      <span className="kp-switch-label">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        className={'kp-switch' + (checked ? ' is-checked' : '')}
        onClick={(e) => { e.stopPropagation(); onChange(!checked) }}
      >
        <span className="kp-switch-thumb" />
      </button>
    </div>
  )
}

export function KernelPolicyPanel({ t, notify }) {
  const [policy, setPolicy] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [dirty, setDirty] = useState(false)

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const res = await api('/api/system-policy')
      setPolicy(res.policy || res)
      setDirty(false)
    } catch (e) {
      setError(e.message || 'LOAD_FAILED')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  function update(section, key, value) {
    setPolicy((prev) => ({
      ...prev,
      [section]: { ...(prev?.[section] || {}), [key]: value },
    }))
    setDirty(true)
  }

  async function save() {
    if (!policy || saving) return
    setSaving(true)
    setError(null)
    try {
      const res = await api('/api/system-policy', { method: 'PUT', body: policy })
      setPolicy(res.policy || res)
      setDirty(false)
      notify?.(t('系统策略已保存；实际使用情况请查看运行记录。', 'System policy saved. Check run records for actual use.'))
    } catch (e) {
      setError(e.message || 'SAVE_FAILED')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return <section className="kp-panel"><p className="kp-empty">{t('正在读取系统策略…', 'Loading system policy…')}</p></section>
  }
  if (!policy) {
    return (
      <section className="kp-panel">
        <p className="kp-empty">{t('无法读取系统策略：', 'Failed to load policy: ')}{error}</p>
        <button type="button" className="kp-btn" onClick={load}><ArrowClockwise size={14} />{t('重试', 'Retry')}</button>
      </section>
    )
  }

  return (
    <section className="kp-panel" data-testid="developer-policy-panel" aria-label={t('系统策略维护', 'System policy maintenance')}>
      <header className="kp-header">
        <div className="kp-title">
          <SlidersHorizontal size={18} weight="duotone" aria-hidden="true" />
          <div>
            <h2>{t('系统策略维护', 'System Policy Maintenance')}</h2>
            <p>{t('修改保存到共享系统配置。配置值与本轮实际采用的安排分别记录。', 'Changes are saved to shared system configuration. Configured values and actual run decisions are distinct.')}</p>
          </div>
        </div>
        <div className="kp-actions">
          <button type="button" className="kp-btn" onClick={load} disabled={saving}>
            <ArrowClockwise size={14} />{t('刷新', 'Reload')}
          </button>
          <button type="button" className="kp-btn primary" data-testid="policy-save-btn" onClick={save} disabled={!dirty || saving}>
            {saving ? <ArrowClockwise size={14} /> : dirty ? <FloppyDisk size={14} /> : <Check size={14} />}
            {saving ? t('保存中…', 'Saving…') : dirty ? t('保存配置', 'Save configuration') : t('已同步', 'Synced')}
          </button>
        </div>
      </header>

      {error && <p className="kp-error" role="alert">{error}</p>}

      <div className="kp-grid">
        <article className="kp-card">
          <h3>{t('智能路由与多 Agent 协作', 'Intelligent Routing & Multi-Agent')}</h3>
          <PolicySwitch
            checked={policy.routing?.enablePreTriage !== false}
            onChange={(val) => update('routing', 'enablePreTriage', val)}
            label={t('前置分诊配置', 'Pre-triage setting')}
          />
          <label className="kp-field">
            <span>{t('分诊思考档位 (triageEffort)', 'Triage effort tier')}</span>
            <select
              value={policy.routing?.triageEffort || 'off'}
              onChange={(e) => update('routing', 'triageEffort', e.target.value)}
            >
              {EFFORT_OPTIONS.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
            </select>
          </label>
          <p className="kp-evidence-note">{t('前置分诊及其档位可保存；当前主生成路径尚无使用这两项的证据，不能据此认定已生效。', 'Pre-triage and its effort can be saved. Their use in the main generation path has not been established.')}</p>
          <PolicySwitch
            checked={policy.routing?.autoStyleDirectApply !== false}
            onChange={(val) => update('routing', 'autoStyleDirectApply', val)}
            label={t('点选元素修改样式直接生效（免点二次采用）', 'Auto-apply picked-element style edits directly')}
          />
          <PolicySwitch
            checked={policy.routing?.enablePlanGate !== false}
            onChange={(val) => update('routing', 'enablePlanGate', val)}
            label={t('重要业务变更启用 Plan 确认闸门', 'Enable Plan confirmation gate for high-impact changes')}
          />
          <PolicySwitch
            checked={policy.routing?.enableCheckpointUndo !== false}
            onChange={(val) => update('routing', 'enableCheckpointUndo', val)}
            label={t('允许对话检查点一键回退（Checkpoint Undo）', 'Enable conversation Checkpoint Undo')}
          />
          <div className="kp-row2">
            <label className="kp-field">
              <span>{t('自愈最大轮次 (maxSelfHealRounds)', 'Max self-heal rounds')}</span>
              <input
                type="number"
                min={0}
                max={5}
                value={policy.routing?.maxSelfHealRounds ?? 2}
                onChange={(e) => update('routing', 'maxSelfHealRounds', Number(e.target.value))}
              />
            </label>
            <label className="kp-field">
              <span>{t('并行 Teamwork 最小模块数', 'Teamwork min modules')}</span>
              <input
                type="number"
                min={2}
                max={10}
                value={policy.routing?.teamworkMinModules ?? 2}
                onChange={(e) => update('routing', 'teamworkMinModules', Number(e.target.value))}
              />
            </label>
          </div>
        </article>

        <article className="kp-card">
          <h3>{t('附件解析与多模态上限', 'Attachment Parsing & Multimodal Limits')}</h3>
          <PolicySwitch
            checked={policy.attachments?.requireTextWithAttachments !== false}
            onChange={(val) => update('attachments', 'requireTextWithAttachments', val)}
            label={t('上传附件时要求至少写一句文字说明', 'Require at least one sentence of text with attachments')}
          />
          <div className="kp-row2">
            <label className="kp-field">
              <span>{t('单轮最多附件数', 'Max attachments / turn')}</span>
              <input
                type="number"
                min={1}
                max={20}
                value={policy.attachments?.maxPerTurn ?? 5}
                onChange={(e) => update('attachments', 'maxPerTurn', Number(e.target.value))}
              />
            </label>
            <label className="kp-field">
              <span>{t('扫描版 PDF 视觉转图页数', 'Scanned PDF vision pages')}</span>
              <input
                type="number"
                min={0}
                max={12}
                value={policy.attachments?.maxPdfVisualPages ?? 4}
                onChange={(e) => update('attachments', 'maxPdfVisualPages', Number(e.target.value))}
              />
            </label>
          </div>
          <div className="kp-row2">
            <label className="kp-field">
              <span>{t('图片大小上限 (MB)', 'Max image size (MB)')}</span>
              <input
                type="number"
                min={1}
                max={50}
                value={policy.attachments?.maxImageMB ?? 10}
                onChange={(e) => update('attachments', 'maxImageMB', Number(e.target.value))}
              />
            </label>
            <label className="kp-field">
              <span>{t('文档大小上限 (MB)', 'Max document size (MB)')}</span>
              <input
                type="number"
                min={1}
                max={100}
                value={policy.attachments?.maxDocMB ?? 20}
                onChange={(e) => update('attachments', 'maxDocMB', Number(e.target.value))}
              />
            </label>
          </div>
          <label className="kp-field">
            <span>{t('文档正文提取字符上限', 'Max extracted chars')}</span>
            <input
              type="number"
              min={2000}
              max={400000}
              step={2000}
              value={policy.attachments?.maxExtractedChars ?? 60000}
              onChange={(e) => update('attachments', 'maxExtractedChars', Number(e.target.value))}
            />
          </label>
        </article>

        <article className="kp-card">
          <h3>{t('上下文预算与压缩策略', 'Context Window & Compaction')}</h3>
          <div className="kp-row2">
            <label className="kp-field">
              <span>{t('工作区上下文预算 (tokens)', 'Working budget (tokens)')}</span>
              <input
                type="number"
                min={32000}
                max={1048576}
                step={16000}
                value={policy.context?.workingBudgetTokens ?? 256000}
                onChange={(e) => update('context', 'workingBudgetTokens', Number(e.target.value))}
              />
            </label>
            <label className="kp-field">
              <span>{t('压缩保留最近轮数', 'Keep recent turns on compact')}</span>
              <input
                type="number"
                min={2}
                max={20}
                value={policy.context?.compactKeepRecent ?? 4}
                onChange={(e) => update('context', 'compactKeepRecent', Number(e.target.value))}
              />
            </label>
          </div>
          <details className="kp-raw">
            <summary>{t('查看原始 JSON 策略快照', 'Inspect raw policy JSON')}</summary>
            <pre>{JSON.stringify(policy, null, 2)}</pre>
          </details>
        </article>
      </div>
    </section>
  )
}
