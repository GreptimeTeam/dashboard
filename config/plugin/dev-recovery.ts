import type { Plugin } from 'vite'

/**
 * Dev-only safety net for HMR failure modes that leave the page stuck until a
 * full reload (or a pointless "restart the dev server").
 *
 * Observed in this app:
 *
 * 1. A module request fails while the page loads — e.g. Vite re-optimizes
 *    dependencies mid-session ("new dependencies optimized: …") and an
 *    in-flight request hits a stale hash ("Outdated Optimize Dep"), or a
 *    dynamic import of a route / locale chunk is aborted. The entry module
 *    graph dies before `app.mount()` runs, so the page is blank with no error
 *    overlay.
 * 2. A module error during instantiation (a wrong named import, a typo in a
 *    bare specifier) leaves the same dead graph. Vite then delivers the *fix*
 *    as a normal HMR update, which is applied to a page that has no running
 *    app — so saving the corrected file does nothing and the page stays white.
 * 3. Vue SFC HMR leaves a reused instance with a fresh render function but
 *    missing setup bindings (e.g. `form` undefined → `form.is_admin` throws in
 *    the render function). The stack looks like a real bug; a soft reload
 *    clears it. `main.ts` reports these via `window.__viteDevRecovery`.
 * 4. Vue's component HMR `reload` reuses the old component object and never
 *    re-runs setup for a `<KeepAlive>`-cached instance that is currently
 *    deactivated. A script edit that adds/removes bindings then renders that
 *    cached component with a template that no longer matches its setup state.
 *    `@vitejs/plugin-vue` 3.x also keeps a stale `prevDescriptor` and can
 *    mistake a dependency-triggered update for a template-only update, so the
 *    same mismatch happens for plain module edits.
 *
 * The client below therefore only lets template and style updates apply in
 * place. Any other HMR update (SFC script, TS/TSX module, React component,
 * helper module) reloads the page. Reloads triggered by errors are throttled
 * so a genuinely broken file cannot cause a reload loop.
 */
const RECOVERY_CLIENT = `
;(() => {
  const WINDOW_MS = 30000
  const MAX_RELOADS = 3
  const COOLDOWN_MS = 1000
  const HMR_GRACE_MS = 8000
  const KEY = '__vite_dev_recovery__'
  const ROOTS = ['#app', '#react-root']
  const PATTERNS = [
    /Failed to fetch dynamically imported module/i,
    /error loading dynamically imported module/i,
    /Importing a module script failed/i,
    /Outdated Optimize Dep/i,
    /504 \\(Outdated Optimize Dep\\)/i,
    /does not provide an export named/i,
    /Unable to preload CSS for/i,
  ]
  const RENDER_DESYNC = /Cannot read propert(?:y|ies) of (?:undefined|null)/i
  const RENDER_INFO = /render function|component update|scheduler flush/i
  // SFC template and style blocks are compiled into separate modules and only
  // need rerender / CSS replacement. Everything else can invalidate setup
  // bindings or module singletons, which cannot be patched in place.
  const SAFE_UPDATE = /(?:[?&]vue&type=(?:template|style)(?:&|$))|\\.(?:css|less|scss|sass|styl|stylus)(?:[?#]|$)/i
  const isSafeUpdate = (update) => SAFE_UPDATE.test(String((update && update.path) || ''))

  let moduleErrorSeen = false
  let lastReloadAt = 0
  let lastHmrAt = 0

  const appMounted = () =>
    ROOTS.some((selector) => {
      const root = document.querySelector(selector)
      return !!root && root.childElementCount > 0
    })

  const takeBudget = () => {
    const now = Date.now()
    let state = { t: 0, n: 0 }
    try {
      state = JSON.parse(sessionStorage.getItem(KEY) || 'null') || state
    } catch {}
    if (!state.t || now - state.t > WINDOW_MS) state = { t: now, n: 0 }
    if (state.n >= MAX_RELOADS) return false
    state.n += 1
    try {
      sessionStorage.setItem(KEY, JSON.stringify(state))
    } catch {}
    return true
  }

  const reload = (reason, force) => {
    if (Date.now() - lastReloadAt < COOLDOWN_MS) return
    if (!force && !takeBudget()) {
      console.error(
        '[dev-recovery] page is broken (' + reason + ') and the reload limit is reached; ' +
          'fix the error above — the next successful save will reload the page.'
      )
      return
    }
    lastReloadAt = Date.now()
    console.warn('[dev-recovery] ' + reason + ' → reloading page')
    location.reload()
  }

  const onModuleError = (reason) => {
    moduleErrorSeen = true
    reload(reason)
  }

  const matches = (message) => PATTERNS.some((pattern) => pattern.test(message))

  const reportVueError = (err, info) => {
    const message = String((err && (err.message || err)) || '')
    const context = String(info || '')
    if (!message || !RENDER_DESYNC.test(message) || !RENDER_INFO.test(context)) return
    if (!lastHmrAt || Date.now() - lastHmrAt > HMR_GRACE_MS) return
    reload('vue render desync after HMR (' + message + ')')
  }

  window.__viteDevRecovery = { reportVueError }

  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault?.()
    onModuleError('module preload failed')
  })

  window.addEventListener(
    'error',
    (event) => {
      const message = String(event?.message || event?.target?.src || '')
      if (message && matches(message)) onModuleError(message)
    },
    true
  )

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event?.reason
    const message = String((reason && (reason.message || reason)) || '')
    if (message && matches(message)) onModuleError(message)
  })

  // Reuse the HMR client Vite already loaded (same module URL → same instance,
  // no second websocket) to notice saves that arrive while the app is dead.
  const watchHmr = async () => {
    try {
      const script = document.querySelector('script[type="module"][src*="@vite/client"]')
      if (!script || !script.src) return
      const client = await import(/* @vite-ignore */ script.src)
      if (!client || typeof client.createHotContext !== 'function') return
      const hot = client.createHotContext('/@vite/dev-recovery')
      const markHmr = () => {
        lastHmrAt = Date.now()
      }
      const check = () => {
        if (!moduleErrorSeen || appMounted()) return
        reload('app did not mount after an update', true)
      }
      hot.on('vite:beforeUpdate', (payload) => {
        markHmr()
        const updates = payload && Array.isArray(payload.updates) ? payload.updates : []
        if (updates.some((update) => !isSafeUpdate(update))) {
          console.debug('[dev-recovery] component script/module change → full page reload')
          // Drop the update so Vite does not touch the old module graph before
          // the reload replaces it with one compiled from the current files.
          payload.updates.length = 0
          location.reload()
          return
        }
        check()
      })
      hot.on('vite:afterUpdate', () => {
        markHmr()
        check()
      })
      hot.on('vite:ws:connect', check)
    } catch (error) {
      console.debug('[dev-recovery] could not watch HMR updates', error)
    }
  }
  watchHmr()
})()
`

export default function devRecoveryPlugin(): Plugin {
  return {
    name: 'greptime:dev-recovery',
    apply: 'serve',
    // `vite-plugin-html` regenerates the whole document from the template file, so
    // this has to run after the regular html hooks or the tag gets dropped.
    transformIndexHtml: {
      order: 'post',
      transform(html) {
        return {
          html,
          tags: [
            {
              tag: 'script',
              attrs: { type: 'module' },
              children: RECOVERY_CLIENT,
              injectTo: 'head-prepend',
            },
          ],
        }
      },
    },
  }
}
