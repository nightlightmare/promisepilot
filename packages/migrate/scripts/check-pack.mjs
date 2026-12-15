// Checks the tarball `pnpm pack` produces (what `scripts/release.mjs` publishes): no `workspace:`
// range left in package.json, README and LICENSE included, the bin starts with its shebang and
// the CommonJS transform is there (ADR 41). Run by `pnpm check:publish` after `pnpm build`.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const out = mkdtempSync(join(tmpdir(), 'check-pack-'))
try {
  execFileSync('pnpm', ['pack', '--pack-destination', out], { stdio: 'ignore' })
  const tgz = join(
    out,
    readdirSync(out).find((f) => f.endsWith('.tgz')),
  )
  const files = execFileSync('tar', ['-tzf', tgz], { encoding: 'utf8' }).split('\n')
  const read = (file) =>
    execFileSync('tar', ['-xzOf', tgz, `package/${file}`], { encoding: 'utf8' })

  assert.doesNotMatch(read('package.json'), /workspace:/, 'packed package.json has workspace:')
  for (const file of ['README.md', 'LICENSE', 'dist/cli.js', 'dist/transform.cjs']) {
    assert.ok(files.includes(`package/${file}`), `${file} is missing from the tarball`)
  }
  assert.ok(read('dist/cli.js').startsWith('#!/usr/bin/env node\n'), 'dist/cli.js has no shebang')
  assert.ok(!files.some((f) => f.includes('/test/')), 'the tarball contains test files')
  console.log(`${files.filter(Boolean).length} files packed; manifest, bin and transform OK`)
} finally {
  rmSync(out, { recursive: true, force: true })
}
