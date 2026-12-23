// Money is in cents. Apply the threshold to the original total, then round once.
export function quoteTotal({ price, count, rate }, rules) {
  if (
    !/^\d+(?:\.\d{1,2})?$/.test(price) ||
    !/^\d+$/.test(count) ||
    +count < 1 ||
    !/^\d{1,3}(?:\.\d{1,2})?$/.test(rate) ||
    +rate > 100
  )
    return null
  const amount = Math.round(+price * 100) * Number(count)
  if (!Number.isSafeInteger(amount * 10000 + 5000)) return null
  const discount = Math.round(+rate * 100)
  const extra = rules.threshold && amount >= rules.threshold * 100 ? rules.rebate * 100 : 0
  const discounted = Math.round((amount * (10000 - discount)) / 10000)
  const net = Math.max(0, discounted - extra)
  return { amount, net, extra: discounted - net, saved: amount - net }
}

export function quoteFields(p) {
  return {
    price: 280,
    count: 3,
    rate: (p.preview?.rules ?? p.rules).rate,
    ...p[p.preview ? 'quoteDraft' : 'quote'],
  }
}
