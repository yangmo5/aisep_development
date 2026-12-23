import React from 'react'
import { Calculator, ArrowCounterClockwise } from '@phosphor-icons/react'
import { quoteTotal, quoteFields } from './calculator.mjs'
import { activeRules } from './business.mjs'
import { Field, AppTitle } from './ui.jsx'
export function Price({ p, save, t }) {
  const k = p.preview ? 'quoteDraft' : 'quote',
    fields = quoteFields(p)
  const valid = quoteTotal(fields, activeRules(p)),
    { net, amount } = valid || {},
    money = (cents) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'CNY' })
  return (
    <div className="product price">
      <AppTitle icon={Calculator} title={t('折扣计算器', 'Discount calculator')} />
      <section>
        <h3>{t('计算报价', 'Estimate')}</h3>
        {[
          ['price', t('商品单价（元）', 'Unit price (CNY)')],
          ['count', t('数量', 'Quantity')],
          ['rate', t('优惠比例（%）', 'Discount (%)')],
        ].map(([id, label]) => (
          <Field key={id} label={label}>
            <input
              type="number"
              step={id === 'count' ? 1 : 0.01}
              min={id === 'count' ? 1 : 0}
              data-discount={id === 'rate' ? '' : undefined}
              data-ref={label}
              value={fields[id]}
              onChange={(e) => save({ ...p, [k]: { ...p[k], [id]: e.target.value } })}
            />
          </Field>
        ))}
        <button className="quiet" onClick={() => save({ ...p, [k]: {} })}>
          <ArrowCounterClockwise />
          {t('恢复默认', 'Restore defaults')}
        </button>
        {activeRules(p).threshold > 0 && (
          <p className="deal-note">
            {t(
              `原价满 ${activeRules(p).threshold} 元，折后再减 ${activeRules(p).rebate} 元`,
              `Spend ¥${activeRules(p).threshold} to save another ¥${activeRules(p).rebate}`,
            )}
          </p>
        )}
        {valid ? (
          <div className="total" data-ref={t('折后总价', 'Total')}>
            <span>{t('应付金额', 'Amount due')}</span>
            <strong>{money(net)}</strong>
            <small>
              {t('原价', 'List price')} {money(amount)}　{t('节省', 'Saved')} {money(amount - net)}
            </small>
          </div>
        ) : (
          <p className="form-error">
            {t('请检查金额、数量与折扣比例。', 'Check the price, quantity and discount.')}
          </p>
        )}
      </section>
    </div>
  )
}
