import { strict as assert } from 'node:assert'
import { quoteTotal } from '../src/calculator.mjs'
import { rules } from '../src/rules.mjs'
import { start } from '../app/server.mjs'
const quote = (price, count = 1, rate = rules.rate) => quoteTotal({ price, count, rate }, rules)
const threshold = rules.threshold || 100,
  rebate = rules.rebate || 0
assert.equal(quote(threshold - 0.01, 1, 0).net, threshold * 100 - 1)
assert.equal(quote(threshold, 1, 0).net, 100 * (threshold - rebate))
assert.equal(quote(threshold, 2).net, Math.max(0, 2 * threshold * (100 - rules.rate) - 100 * rebate))
assert.equal(quote(threshold, 1, 100).net, 0)
assert.equal(quote(0.1, 1, 15).net, 9)
assert.equal(quote('', 1), null)
assert.equal(quote(10, 0), null)
assert.equal(quote(1, 1, 101), null)
const app = await start({ port: 0 })
try {
  assert.match(await (await fetch(app.url)).text(), /<div id="root">/)
} finally {
  await app.close()
}
console.log(JSON.stringify({ passed: true, steps: 9, scenarios: 3 }))
