// Size column (ADR 42): min+gzip of the typical import, measured by size-limit's CLI (`--json`)
// with the preset and `gzip: true` of the package's own budgets, on generated entry files
// (`import x from 'p-limit'; console.log(x)`). promisepilot is imported from the built `dist`.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const pkgDir = fileURLToPath(new URL('../..', import.meta.url))

/** The source of the entry file for `entry` (see `sizeEntries` in libraries.mjs). */
export function entrySource(entry) {
  const from = entry.from.startsWith('promisepilot/')
    ? `../../../dist/${entry.from.slice('promisepilot/'.length)}.js`
    : entry.from
  const name = entry.import === 'x' ? 'x' : entry.import.slice(2, -2)
  return `import ${entry.import} from '${from}'\nconsole.log(${name})\n`
}

/** Measures every entry; returns `{ [id]: bytes }`. */
export function measureSizes(entries) {
  // Inside the package (node_modules/.cache), so the entries resolve its devDependencies.
  const cache = join(pkgDir, 'node_modules', '.cache')
  mkdirSync(cache, { recursive: true })
  const dir = mkdtempSync(join(cache, 'promisepilot-compare-'))
  try {
    const ids = Object.keys(entries)
    const checks = ids.map((id, i) => {
      writeFileSync(join(dir, `${i}.js`), entrySource(entries[id]))
      return { name: id, path: `${i}.js`, gzip: true }
    })
    const config = join(dir, '.size-limit.json')
    writeFileSync(config, JSON.stringify(checks))
    const require = createRequire(import.meta.url)
    const bin = join(dirname(require.resolve('size-limit/package.json')), 'bin.js')
    const out = execFileSync(process.execPath, [bin, '--json', '--config', config], {
      cwd: pkgDir,
      encoding: 'utf8',
    })
    const results = JSON.parse(out)
    return Object.fromEntries(results.map((r) => [r.name, r.size]))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
