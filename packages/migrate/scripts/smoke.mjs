// Smoke test of the built bin, without a test framework: `node scripts/smoke.mjs` after
// `pnpm -r build` (Node 20+, design Q59). Runs `dist/cli.js --dry --run-in-band` on a copy of some
// fixtures and checks the exit code, the summary, and that no file was written.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const bin = fileURLToPath(new URL('../dist/cli.js', import.meta.url))
const fixtures = fileURLToPath(new URL('../test/fixtures/', import.meta.url))
const cases = [
  'p-debounce/inline-fn.input.js',
  'p-debounce/inline-fn-typed.input.ts',
  'p-debounce/inline-fn-component.input.tsx',
  'p-debounce/reference-fn-cjs.input.js',
  'p-debounce/no-p-debounce.input.js',
  'p-retry/abort-error.input.js',
]
// Copied flat: `p-retry/abort-error.input.js` → `p-retry-abort-error.input.js`.
const flat = (name) => name.replace('/', '-')

const dir = mkdtempSync(join(tmpdir(), 'promisepilot-migrate-smoke-'))
try {
  for (const name of cases) copyFileSync(join(fixtures, name), join(dir, flat(name)))
  const run = (...args) =>
    spawnSync(process.execPath, [bin, ...args], { cwd: dir, encoding: 'utf8' })

  const version = run('--version')
  assert.equal(version.status, 0, version.stderr)
  assert.match(version.stdout, /^\d+\.\d+\.\d+/)

  const r = run('--dry', '--run-in-band', '.')
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(
    r.stdout,
    /Files: 5 would change, 0 unchanged, 1 skipped \(no source package\), 0 failed/,
  )
  assert.match(
    r.stdout,
    /debounce-fn-signal \(1\)[^\n]*\n\s+p-debounce-reference-fn-cjs\.input\.js:4\n/,
  )
  assert.match(r.stdout, /retry-stop \(4\)[^\n]*\n\s+p-retry-abort-error\.input\.js:7\n/)
  assert.match(r.stdout, /p-retry: promisepilot also retries TypeErrors/)
  for (const name of cases)
    assert.equal(
      readFileSync(join(dir, flat(name)), 'utf8'),
      readFileSync(join(fixtures, name), 'utf8'),
      `${name} was written in a dry run`,
    )

  const usage = run('--only', 'p-map')
  assert.equal(usage.status, 2)
  console.log(
    `smoke OK: @promisepilot/migrate ${version.stdout.trim()} (bin, dry run, usage error)`,
  )
} finally {
  rmSync(dir, { recursive: true, force: true })
}
