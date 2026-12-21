/**
 * Node smoke test for client.js: renders the chip in a stubbed DSH context and checks
 * the two-currency line, the honesty fallbacks and the row geometry.
 *
 * Run: node test-client.mjs
 */
import assert from 'node:assert/strict'
import { RATE, loadChip, textOf } from './harness.mjs'

async function render(options) {
  const button = await loadChip(options)
  const spans = button.children.filter((child) => child && child.type === 'span')
  const amountColumn = spans[spans.length - 1]
  return {
    main: textOf(amountColumn.children[0]),
    alternate: amountColumn.children[1] ? textOf(amountColumn.children[1]) : undefined,
    title: button.props.title,
    label: button.props['aria-label'],
    style: button.props.style,
    amountRow: amountColumn.props.style,
    order: amountColumn.children.map((child) => textOf(child)),
  }
}

// Yuan wallet: the second line converts to dollars.
const yuan = await render({ wallets: [{ currency: 'CNY', balance: 123.456 }] })
assert.equal(yuan.main, '¥123,45', 'yuan amount keeps the settings-page rounding')
assert.equal(yuan.alternate, '≈ $18,40', 'yuan wallet shows a dollar estimate')
assert.match(yuan.title, /Курс USD→CNY: 6\.7084/, 'tooltip carries the rate')
assert.match(yuan.label, /≈ \$18,40/, 'screen-reader label carries both currencies')
assert.equal(yuan.style.width, '100%', 'the row keeps the footer slot width')
assert.equal(yuan.style.margin, '0 0 2px 0', 'and the footer slot margins')
assert.equal(yuan.style.padding, '0 10px', 'so the money stays where the plugin always put it')
assert.equal(yuan.style.boxSizing, 'border-box', 'the padding lives inside the row width')
assert.equal(yuan.amountRow.flexDirection, 'row', 'the dollars sit to the right of the yuan, on one line')
assert.equal(yuan.amountRow.alignItems, 'baseline', 'both amounts share a baseline')
assert.deepEqual(yuan.order, ['¥123,45', '≈ $18,40'], 'main amount first, conversion second')

// Dollar wallet: the second line converts to yuan.
const dollar = await render({ wallets: [{ currency: 'USD', balance: 20 }] })
assert.equal(dollar.main, '$20,00', 'dollar amount is primary for a dollar wallet')
assert.equal(dollar.alternate, '≈ ¥134,16', 'dollar wallet shows a yuan estimate')

// The $512 row shown in the README and screenshots.
const featured = await render({
  wallets: [
    { currency: 'USD', balance: 512 },
    { currency: 'CNY', balance: 0 },
  ],
})
assert.equal(featured.main, '$512,00', 'the chip shows $512.00')
assert.equal(featured.alternate, '≈ ¥3\u00a0434,69', 'and the yuan equivalent at the display rate')

// An empty dollar wallet next to a funded yuan wallet: the exchange estimate, not $0.00.
const emptyDollar = await render({
  wallets: [
    { currency: 'CNY', balance: 500 },
    { currency: 'USD', balance: 0 },
  ],
})
assert.equal(emptyDollar.main, '¥500,00', 'the funded wallet stays primary')
assert.equal(emptyDollar.alternate, '≈ $74,53', 'a zero wallet does not become the second line')

// Two funded wallets: the second line is the real one, not an estimate.
const both = await render({
  wallets: [
    { currency: 'CNY', balance: 100 },
    { currency: 'USD', balance: 5 },
  ],
})
assert.equal(both.main, '¥100,00')
assert.equal(both.alternate, '$5,00', 'a funded dollar wallet beats a converted estimate')
assert.ok(!both.alternate.includes('≈'))

// No rate yet, but a cached one survives an offline request.
const cached = await render({
  wallets: [{ currency: 'CNY', balance: 67.09 }],
  rateFails: true,
  cached: { rates: RATE, at: 1796256151000, fetchedAt: Date.now() },
})
assert.equal(cached.alternate, '≈ $10,00', 'a cached rate still converts when the request fails')

// No rate at all: the chip stays honest instead of inventing a number.
const offline = await render({ wallets: [{ currency: 'CNY', balance: 10 }], rateFails: true })
assert.equal(offline.alternate, undefined, 'no second line without any rate')
assert.match(offline.title, /Курс USD→CNY получить не удалось/, 'tooltip says the rate is missing')

// English locale keeps English strings.
const english = await render({ wallets: [{ currency: 'CNY', balance: 123.456 }], locale: 'en' })
assert.equal(english.main, '¥123.45')
assert.equal(english.alternate, '≈ $18.40')
assert.match(english.title, /Rate USD→CNY: 6\.7084/)

// The collapsed rail renders the same pair without the label.
const rail = await loadChip({ wallets: [{ currency: 'USD', balance: 500 }], wide: false })
assert.equal(rail.props.style.width, 'auto', 'the rail keeps its own width')
assert.equal(textOf(rail).includes('Баланс'), false, 'the rail has no label text')

console.log('client.js smoke test: 9 scenarios passed')
