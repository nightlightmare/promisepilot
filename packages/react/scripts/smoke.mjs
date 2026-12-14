// Smoke test against the built `dist` and the built core, without a test framework:
// `node scripts/smoke.mjs` after `pnpm -r build`. Both builds load, export the hooks, and render
// idle state on the server without calling anything.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'

const require = createRequire(import.meta.url)

const check = (m) => {
  let calls = 0
  const fn = async () => calls++
  function Probe() {
    const a = m.useDebouncedAsync(fn, 300)
    const b = m.useLatestAsync(fn)
    assert.equal(typeof a.run, 'function')
    assert.equal(typeof a.flush, 'function')
    assert.equal(typeof b.cancel, 'function')
    return createElement('p', null, `${a.status} ${b.status}`)
  }
  assert.equal(renderToString(createElement(Probe)), '<p>idle idle</p>')
  assert.equal(calls, 0)
}

check(await import('../dist/index.js'))
check(require('../dist/index.cjs'))
console.log('smoke OK: @promisepilot/react (ESM, CJS)')
