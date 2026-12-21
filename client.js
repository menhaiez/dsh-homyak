window.__ModuleLoader__.load({
  id: 'dsh-homyak',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const STRINGS = {
      ru: {
        balance: 'Баланс',
        loading: 'Загружаю баланс…',
        failed: 'Не удалось получить баланс. Нажмите, чтобы повторить.',
        bonus: 'Бонусы',
        refresh: 'Нажмите, чтобы обновить',
        rate: 'Курс USD→CNY',
        rateMissing: 'Курс USD→CNY получить не удалось',
      },
      en: {
        balance: 'Balance',
        loading: 'Loading balance…',
        failed: 'Could not read the balance. Click to retry.',
        bonus: 'Granted',
        refresh: 'Click to refresh',
        rate: 'Rate USD→CNY',
        rateMissing: 'Could not read the USD→CNY rate',
      },
    }

    /** Cached USD-based rates, so the second currency survives a failed request. */
    const FX_KEY = 'dsh-homyak:fx'
    const FX_TTL_MS = 6 * 60 * 60 * 1000
    const FX_TIMEOUT_MS = 8000
    const FX_SOURCES = [
      {
        url: 'https://open.er-api.com/v6/latest/USD',
        pick: (body) => {
          if (!body || body.result !== 'success' || !body.rates) return undefined
          const at = Number(body.time_last_update_unix) > 0 ? Number(body.time_last_update_unix) * 1000 : 0
          return { rates: body.rates, at }
        },
      },
      {
        url: 'https://api.frankfurter.dev/v1/latest?base=USD',
        pick: (body) => {
          if (!body || !body.rates || typeof body.rates !== 'object') return undefined
          const at = body.date ? Date.parse(`${body.date}T00:00:00Z`) : 0
          return { rates: { ...body.rates, USD: 1 }, at: Number.isFinite(at) ? at : 0 }
        },
      },
    ]

    return {
      inject: ['slots', 'locale', 'remote', 'remote.account', 'accountUi'],
      apply(ctx) {
        const listeners = new Set()
        let state = { status: 'idle' }
        let inflight
        let fx = readFxCache()
        let fxInflight

        const strings = () => STRINGS[localeId() === 'ru' ? 'ru' : 'en']
        const localeId = () => String(ctx.locale.getSnapshot().active || '').toLowerCase().slice(0, 2)
        const publish = (next) => {
          state = next
          for (const listener of listeners) listener()
        }
        const snapshot = () => state
        const subscribe = (listener) => {
          listeners.add(listener)
          return () => {
            listeners.delete(listener)
          }
        }

        function readFxCache() {
          try {
            const raw = window.localStorage.getItem(FX_KEY)
            if (!raw) return undefined
            const parsed = JSON.parse(raw)
            if (!parsed || typeof parsed !== 'object') return undefined
            const rates = parsed.rates && typeof parsed.rates === 'object' ? parsed.rates : undefined
            if (!rates || !Number.isFinite(Number(rates.CNY))) return undefined
            return {
              rates,
              at: Number(parsed.at) || 0,
              fetchedAt: Number(parsed.fetchedAt) || 0,
            }
          } catch {
            return undefined
          }
        }

        const writeFxCache = (value) => {
          try {
            window.localStorage.setItem(FX_KEY, JSON.stringify(value))
          } catch {
            /* a full or blocked storage only costs the offline fallback */
          }
        }

        async function readRateFromSources() {
          for (const source of FX_SOURCES) {
            let timer
            try {
              const controller = typeof AbortController === 'function' ? new AbortController() : undefined
              if (controller) timer = setTimeout(() => controller.abort(), FX_TIMEOUT_MS)
              const response = await fetch(source.url, {
                cache: 'no-store',
                credentials: 'omit',
                signal: controller ? controller.signal : undefined,
              })
              if (!response.ok) continue
              const picked = source.pick(await response.json())
              if (!picked || !Number.isFinite(Number(picked.rates.CNY)) || Number(picked.rates.CNY) <= 0) continue
              return { rates: picked.rates, at: picked.at || 0, fetchedAt: Date.now() }
            } catch {
              /* try the next source */
            } finally {
              if (timer) clearTimeout(timer)
            }
          }
          return undefined
        }

        /**
         * Keep a USD-based rate table for the second currency.
         * @param force - refresh even inside the freshness window.
         */
        const ensureRate = (force) => {
          if (fxInflight) return fxInflight
          if (!force && fx && Date.now() - fx.fetchedAt < FX_TTL_MS) return Promise.resolve(fx)
          fxInflight = readRateFromSources()
            .then((next) => {
              if (!next) return fx
              fx = next
              writeFxCache(next)
              publish({ ...state })
              return fx
            })
            .catch(() => fx)
            .then((value) => {
              fxInflight = undefined
              return value
            })
          return fxInflight
        }

        /** True only while a Platform account grant is stored and healthy. */
        const signedIn = () => {
          let current
          try {
            current = ctx.accountUi.getSnapshot()
          } catch {
            return false
          }
          return Boolean(current && current.view && current.view.status === 'credential-stored' && !current.failed)
        }

        const readBalance = async () => {
          const result = await ctx.remote.account.getBalance(ctx.accountUi.clientMetadata(ctx.locale.getSnapshot().active))
          if (!result || !result.ok) throw new Error('balance request failed')
          return result.value
        }

        /**
         * Read the balance unless a fresh value is already shown.
         * @param force - skip the freshness window.
         */
        const refresh = (force) => {
          if (!signedIn()) {
            publish({ status: 'signed-out' })
            return Promise.resolve()
          }
          if (inflight) return inflight
          if (!force && state.status === 'ready' && Date.now() - state.at < 60_000) return Promise.resolve()
          inflight = (async () => {
            if (state.status !== 'ready') publish({ status: 'loading' })
            try {
              const payload = await readBalance()
              if (payload === null || payload === undefined) {
                publish({ status: 'signed-out' })
                return
              }
              if (payload.status !== 'ready') {
                publish({ status: 'failed' })
                return
              }
              publish({
                status: 'ready',
                wallets: Array.isArray(payload.value) ? payload.value : [],
                bonusWallets: Array.isArray(payload.bonusWallets) ? payload.bonusWallets : [],
                at: Date.now(),
              })
            } catch (error) {
              console.error('[homyak] balance read failed', error && error.message ? error.message : error)
              publish({ status: 'failed' })
            } finally {
              inflight = undefined
            }
          })()
          return inflight
        }

        /** @param currency - wallet currency; @returns the Platform display symbol. */
        const symbolOf = (currency) => {
          switch (String(currency || '').toUpperCase()) {
            case 'CNY':
            case 'RMB':
            case 'JPY':
              return '¥'
            case 'USD':
              return '$'
            case 'EUR':
              return '€'
            default:
              return currency ? `${currency} ` : '¥'
          }
        }

        /** @param value - amount; @param currency - its currency; @returns text matching the settings page rounding. */
        const formatMoney = (value, currency) => {
          const symbol = symbolOf(currency)
          const amount = Number(value)
          if (!Number.isFinite(amount)) return symbol + value
          if (amount === 0) return symbol + '0.00'
          if (amount > 0 && amount < 0.01) return '<' + symbol + '0.01'
          const truncated = Math.floor(Math.abs(amount) * 100) / 100
          const text = truncated.toLocaleString(localeId() === 'ru' ? 'ru-RU' : 'en-US', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })
          return (amount < 0 ? '-' : '') + symbol + text
        }

        /** @param wallet - account wallet; @returns currency text matching the settings page rounding. */
        const formatWallet = (wallet) => formatMoney(wallet.balance, wallet.currency)

        /** @param currency - ISO code; @returns how many units one USD buys, or undefined. */
        const unitsPerUsd = (currency) => {
          const code = String(currency || '').toUpperCase()
          if (!code) return undefined
          if (code === 'USD') return 1
          if (code === 'RMB') return unitsPerUsd('CNY')
          const rate = fx && fx.rates ? Number(fx.rates[code]) : NaN
          return Number.isFinite(rate) && rate > 0 ? rate : undefined
        }

        /** Convert between two currencies through the USD-based table. */
        const convert = (amount, from, to) => {
          const fromRate = unitsPerUsd(from)
          const toRate = unitsPerUsd(to)
          if (fromRate === undefined || toRate === undefined) return undefined
          return (amount / fromRate) * toRate
        }

        /**
         * Wallets ordered by how much they matter on the chip: the largest positive balance
         * first, then yuan, then whatever the account reports. An account can carry several
         * currencies at once, and the topped-up wallet is not always the first entry.
         */
        const rankedWallets = () => {
          const all = [
            ...(state.wallets || []),
            ...(state.bonusWallets || []),
          ]
          const amountOf = (wallet) => Number(wallet.balance)
          const positive = all
            .filter((wallet) => Number.isFinite(amountOf(wallet)) && amountOf(wallet) > 0)
            .sort((left, right) => amountOf(right) - amountOf(left))
          if (positive.length > 0) return positive
          const yuan = all.filter((wallet) => String(wallet.currency).toUpperCase() === 'CNY')
          if (yuan.length > 0) return yuan
          return all
        }

        const primaryWallet = () => {
          const ranked = rankedWallets()
          return ranked.length > 0 ? ranked[0] : undefined
        }

        /**
         * The other-currency line under the amount: yuan next to dollars, dollars next to
         * yuan. A funded wallet in the target currency wins over a converted estimate — an
         * empty wallet does not, because an extra "$0.00" says nothing about the money.
         * @param wallet - the wallet shown as the main amount.
         */
        const alternateOf = (wallet) => {
          if (!wallet) return undefined
          const amount = Number(wallet.balance)
          if (!Number.isFinite(amount)) return undefined
          const code = String(wallet.currency || '').toUpperCase()
          const target = code === 'USD' ? 'CNY' : 'USD'
          const twin = [...(state.wallets || []), ...(state.bonusWallets || [])].find(
            (candidate) =>
              candidate !== wallet &&
              String(candidate.currency || '').toUpperCase() === target &&
              Number.isFinite(Number(candidate.balance)) &&
              Number(candidate.balance) > 0,
          )
          if (twin) return formatWallet(twin)
          const converted = convert(amount, code, target)
          if (converted === undefined) return undefined
          return '≈ ' + formatMoney(converted, target)
        }

        /** USD→CNY line for the tooltip: the number, its date, and an honest failure text. */
        const rateLine = () => {
          const usdCny = fx && fx.rates ? Number(fx.rates.CNY) : NaN
          if (!Number.isFinite(usdCny) || usdCny <= 0) return strings().rateMissing
          const when = fx.at ? new Date(fx.at).toLocaleDateString(localeId() === 'ru' ? 'ru-RU' : 'en-US') : ''
          return `${strings().rate}: ${usdCny.toFixed(4)}${when ? ' · ' + when : ''}`
        }

        const tooltipText = () => {
          const lines = []
          for (const wallet of state.wallets || []) lines.push(`${strings().balance}: ${formatWallet(wallet)}`)
          for (const wallet of state.bonusWallets || []) lines.push(`${strings().bonus}: ${formatWallet(wallet)}`)
          if (lines.length === 0) lines.push(strings().balance)
          lines.push(rateLine())
          lines.push(strings().refresh)
          return lines.join('\n')
        }

        const coinIcon = () =>
          h(
            'svg',
            {
              width: 14,
              height: 14,
              viewBox: '0 0 24 24',
              'aria-hidden': true,
              style: { flex: 'none', display: 'block' },
            },
            h('rect', {
              x: 3,
              y: 6,
              width: 18,
              height: 12,
              rx: 3,
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: 1.8,
            }),
            h('circle', { cx: 16.5, cy: 12, r: 1.7, fill: 'currentColor' }),
          )

        function BalanceChip(props) {
          const wide = !props || props.wide !== false
          const [view, setView] = React.useState(snapshot())
          React.useEffect(() => subscribe(() => setView(snapshot())), [])
          React.useEffect(() => {
            void ensureRate(false)
            void refresh(false)
          }, [])

          if (!view || view.status === 'signed-out' || view.status === 'idle') return null

          const wallet = primaryWallet()
          const text =
            view.status === 'ready'
              ? wallet
                ? formatWallet(wallet)
                : '—'
              : view.status === 'failed'
                ? '—'
                : '…'
          const alternate = view.status === 'ready' ? alternateOf(wallet) : undefined
          const title = view.status === 'ready' ? tooltipText() : view.status === 'failed' ? strings().failed : strings().loading

          return h(
            'button',
            {
              type: 'button',
              title,
              'aria-label': `${strings().balance}: ${text}${alternate ? ` (${alternate})` : ''}`,
              onClick: () => {
                void ensureRate(true)
                void refresh(true)
              },
              style: {
                display: 'flex',
                alignItems: 'center',
                justifyContent: wide ? 'flex-start' : 'center',
                flexDirection: wide ? 'row' : 'column',
                gap: wide ? 8 : 2,
                boxSizing: 'border-box',
                width: wide ? '100%' : 'auto',
                minHeight: wide ? 32 : 40,
                padding: wide ? '0 10px' : '4px 6px',
                margin: wide ? '0 0 2px 0' : '0 0 2px 0',
                border: '1px solid transparent',
                borderRadius: 8,
                background: 'transparent',
                color: 'var(--dsw-alias-label-secondary)',
                font: 'inherit',
                cursor: 'pointer',
                overflow: 'hidden',
              },
            },
            coinIcon(),
            wide
              ? h(
                  'span',
                  {
                    style: {
                      flex: '1 1 auto',
                      minWidth: 0,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      fontSize: 13,
                      textAlign: 'left',
                    },
                  },
                  strings().balance,
                )
              : null,
            h(
              'span',
              {
                style: {
                  display: 'flex',
                  flexDirection: wide ? 'row' : 'column',
                  alignItems: wide ? 'baseline' : 'center',
                  gap: wide ? 6 : 2,
                  flex: 'none',
                  minWidth: 0,
                  lineHeight: 1.2,
                },
              },
              h(
                'span',
                {
                  style: {
                    color: view.status === 'ready' ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-tertiary)',
                    fontSize: wide ? 13 : 10,
                    fontVariantNumeric: 'tabular-nums',
                    whiteSpace: 'nowrap',
                  },
                },
                text,
              ),
              alternate
                ? h(
                    'span',
                    {
                      title: rateLine(),
                      style: {
                        color: 'var(--dsw-alias-label-tertiary)',
                        fontSize: wide ? 11 : 9,
                        fontVariantNumeric: 'tabular-nums',
                        whiteSpace: 'nowrap',
                      },
                    },
                    alternate,
                  )
                : null,
            ),
          )
        }

        ctx.on('account-ui/change', () => {
          void refresh(false)
        })
        ctx.on('account-ui/refresh', () => {
          void refresh(true)
        })
        ctx.on('locale/change', () => {
          publish({ ...state })
        })
        ctx.effect(() => {
          const timer = setInterval(() => {
            void ensureRate(false)
            void refresh(false)
          }, 300_000)
          return () => {
            clearInterval(timer)
          }
        }, 'homyak: refresh timer')

        ctx.slots.inject('sidebar.footer.action', () =>
          ctx.slots.register(
            {
              name: 'sidebar.footer.action',
              id: 'dsh-homyak',
              order: 10,
            },
            BalanceChip,
          ),
        )
      },
    }
  },
})
