/**
 * Renders the real chip element tree into a static HTML mock of the sidebar footer, so the
 * geometry can be inspected (and screenshotted) without opening DSH.
 *
 * Run: node preview-render.mjs [out.html] [ru|en]
 */
import fs from 'node:fs'
import { loadChip } from './harness.mjs'

const UNITLESS = new Set([
  'flex',
  'flexGrow',
  'flexShrink',
  'flexBasis',
  'fontWeight',
  'lineHeight',
  'opacity',
  'zIndex',
  'order',
])

const kebab = (key) => key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
const escapeHtml = (value) =>
  String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function styleToCss(style = {}) {
  return Object.entries(style)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => {
      const cssValue = typeof value === 'number' && value !== 0 && !UNITLESS.has(key) ? `${value}px` : String(value)
      return `${kebab(key)}:${cssValue}`
    })
    .join(';')
}

const ATTRS = {
  width: 'width',
  height: 'height',
  viewBox: 'viewBox',
  x: 'x',
  y: 'y',
  rx: 'rx',
  cx: 'cx',
  cy: 'cy',
  r: 'r',
  fill: 'fill',
  stroke: 'stroke',
  strokeWidth: 'stroke-width',
  title: 'title',
  'aria-label': 'aria-label',
  'aria-hidden': 'aria-hidden',
  type: 'type',
}

function toHtml(node) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return escapeHtml(node)
  if (Array.isArray(node)) return node.map(toHtml).join('')
  const { type, props, children } = node
  const attrs = []
  const style = styleToCss(props.style)
  if (style) attrs.push(`style="${style}"`)
  for (const [key, name] of Object.entries(ATTRS)) {
    if (props[key] !== undefined) attrs.push(`${name}="${escapeHtml(props[key])}"`)
  }
  const body = (children || []).map(toHtml).join('')
  return `<${type}${attrs.length ? ' ' + attrs.join(' ') : ''}>${body}</${type}>`
}

const locale = process.argv[3] === 'en' ? 'en' : 'ru'

// The $512 row from the README preview. At the rate in harness.mjs it is about ¥3,434.69.
const chip = await loadChip({
  locale,
  wallets: [
    { currency: 'USD', balance: 512 },
    { currency: 'CNY', balance: 0 },
  ],
})

const page = `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<title>Homyak — balance preview</title>
<style>
  :root {
    --dsw-alias-label-primary: #e8eaed;
    --dsw-alias-label-secondary: #9aa0a6;
    --dsw-alias-label-tertiary: #6b7075;
  }
  body { margin: 0; background: #141415; color: #e8eaed; font-family: "Segoe UI", system-ui, sans-serif; -webkit-font-smoothing: antialiased; }
  .panel { width: 279px; box-sizing: border-box; background: #1b1b1c; border-right: 1px solid #242425; padding: 6px 10px 8px; }
  .footer { display: flex; flex-direction: column; }
  .settings { display: flex; align-items: center; gap: 8px; padding: 0 10px; height: 32px; color: #9aa0a6; font: 13px/1 inherit; }
</style>
</head>
<body>
  <div class="panel">
    <div class="footer">
      ${toHtml(chip)}
      <div class="settings">${locale === 'en' ? 'Settings' : 'Настройки'}</div>
    </div>
  </div>
</body>
</html>
`

const out = process.argv[2] || 'preview.html'
fs.writeFileSync(out, page)
console.log(`wrote ${out}`)
