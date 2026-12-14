// Packs the package as `pnpm publish` would and checks the tarball's manifest: `workspace:` ranges
// rewritten to real ones (npm cannot resolve them), the LICENSE copy and the README included.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'promisepilot-otel-pack-'))
try {
  const out = execFileSync('pnpm', ['pack', '--json', '--pack-destination', dir], {
    encoding: 'utf8',
  })
  const { filename } = JSON.parse(out.slice(out.indexOf('{')))
  const tar = (...args) => execFileSync('tar', ['-xzf', filename, ...args], { encoding: 'utf8' })
  const files = execFileSync('tar', ['-tzf', filename], { encoding: 'utf8' }).split('\n')
  for (const f of ['package/LICENSE', 'package/README.md', 'package/dist/index.js']) {
    assert.ok(files.includes(f), `${f} is packed`)
  }
  const manifest = tar('-O', 'package/package.json')
  assert.ok(!manifest.includes('workspace:'), 'no workspace: range in the packed package.json')
  const { devDependencies = {} } = JSON.parse(manifest)
  assert.match(devDependencies.promisepilot ?? '', /^\d/, 'promisepilot pinned to a version')
  console.log(`check-pack ok: ${filename}`)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
