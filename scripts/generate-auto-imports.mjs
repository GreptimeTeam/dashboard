/**
 * Writes the git-ignored files that lint and type-check depend on, without a full build:
 * `.eslintrc-auto-import.json`, `auto-imports.d.ts` and `components.d.ts`.
 *
 * Runs from `prepare`, so a fresh clone can lint and type-check right after `pnpm install`.
 * It drives the plugins configured in config/vite.config.base.ts; options live only there.
 */
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveConfig } from 'vite'

process.chdir(resolve(dirname(fileURLToPath(import.meta.url)), '..'))

// Resolving the config runs every plugin's `configResolved`, which writes components.d.ts.
const { plugins } = await resolveConfig({ configFile: 'config/vite.config.base.ts', logLevel: 'error' }, 'build')

const autoImport = plugins.find((plugin) => plugin.name === 'unplugin-auto-import')
if (!autoImport) throw new Error('unplugin-auto-import is missing from config/vite.config.base.ts')

const run = (hook) => (typeof hook === 'function' ? hook : hook?.handler)?.call({})
await run(autoImport.buildStart) // scan `dirs`
await run(autoImport.buildEnd) // write the declaration and ESLint globals
