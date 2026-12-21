/**
 * Loads client.js in a VM with a stubbed module loader, React and DSH context, so a test
 * (or a preview render) can read the exact element tree the chip produces.
 */
import fs from 'node:fs'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const source = fs.readFileSync(fileURLToPath(new URL('./client.js', import.meta.url)), 'utf8')

/** Fixed CNY-per-USD rate for deterministic tests and previews. */
export const RATE = { USD: 1, CNY: 6.708389 }

/** @returns the plain text inside an element tree. */
export function textOf(node) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return (node.children || []).map(textOf).join('')
}

export function findButton(node) {
  if (!node || typeof node !== 'object') return undefined
  if (Array.isArray(node)) return node.map(findButton).find(Boolean)
  if (node.type === 'button') return node
  return findButton(node.children)
}

/**
 * Render the sidebar chip once and return its button element.
 * @param options.wallets - balance wallets the stubbed account RPC returns.
 * @param options.rateFails - make every rate source throw.
 * @param options.cached - pre-seed the localStorage rate cache.
 */
export async function loadChip(options = {}) {
  const {
    wallets = [],
    bonusWallets = [],
    locale = 'ru',
    rate = RATE,
    rateFails = false,
    cached,
    wide = true,
  } = options

  let definition
  let component
  const effects = []
  const storage = new Map()
  if (cached) storage.set('dsh-homyak:fx', JSON.stringify(cached))

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    AbortController,
    fetch: async () => {
      if (rateFails) throw new Error('offline')
      return {
        ok: true,
        json: async () => ({ result: 'success', time_last_update_unix: 1796256151, rates: rate }),
      }
    },
    window: {
      localStorage: {
        getItem: (key) => (storage.has(key) ? storage.get(key) : null),
        setItem: (key, value) => storage.set(key, value),
      },
      __ModuleLoader__: {
        load: (value) => {
          definition = value
        },
      },
    },
  }
  sandbox.window.window = sandbox.window
  vm.createContext(sandbox)
  vm.runInContext(source, sandbox)

  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: (effect) => {
      effects.push(effect)
    },
  }

  const ctx = {
    locale: { getSnapshot: () => ({ active: locale }) },
    remote: {
      account: {
        getBalance: async () => ({ ok: true, value: { status: 'ready', value: wallets, bonusWallets } }),
      },
    },
    accountUi: {
      getSnapshot: () => ({ view: { status: 'credential-stored' }, failed: false }),
      clientMetadata: () => ({}),
    },
    slots: {
      inject: (_name, fn) => fn(),
      register: (_meta, value) => {
        component = value
      },
    },
    on: () => {},
    effect: () => () => {},
  }

  definition
    .factory((id) => {
      if (id === 'react') return React
      throw new Error(`unexpected require(${id})`)
    })
    .apply(ctx)

  await new Promise((resolve) => setTimeout(resolve, 60))
  component({ wide })
  for (const effect of effects) effect()
  await new Promise((resolve) => setTimeout(resolve, 120))
  return findButton(component({ wide }))
}
