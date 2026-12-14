// Checks the tarball `pnpm pack` produces (what `scripts/release.mjs` publishes): no `workspace:`
// range left in package.json, README and LICENSE included, and `'use client'` as the first
// statement of both builds (ADR 35). Run by `pnpm check:publish` after `pnpm build`.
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
  for (const file of ['README.md', 'LICENSE', 'dist/index.js', 'dist/index.cjs']) {
    assert.ok(files.includes(`package/${file}`), `${file} is missing from the tarball`)
  }
  for (const file of ['dist/index.js', 'dist/index.cjs']) {
    const first = read(file)
      .replace(/^(\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*/, '')
      .split(/[;\n]/, 1)[0]
    assert.match(first, /^(['"])use client\1$/, `${file} does not start with 'use client'`)
  }
  console.log(`${files.filter(Boolean).length} files packed; manifest and directives OK`)
} finally {
  rmSync(out, { recursive: true, force: true })
}
