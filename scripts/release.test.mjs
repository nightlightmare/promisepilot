import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as fc from 'fast-check'
import { afterEach, describe, expect, it } from 'vitest'
import {
  assertNoWorkspaceProtocol,
  changelogSection,
  execute,
  orderPackages,
  plan,
  readPackages,
  releaseTagsOf,
  skippedPackages,
  tagOf,
} from './release.mjs'

const pkg = (name, extra = {}) => ({
  dir: `/ws/${name}`,
  manifest: { name, version: '0.1.0', ...extra },
})
const names = (list) => list.map((p) => p.manifest.name)

describe('orderPackages', () => {
  it('puts the core before the packages that depend on it', () => {
    const ordered = orderPackages([
      pkg('@promisepilot/otel', { peerDependencies: { promisepilot: '>=0.3.0 <1' } }),
      pkg('@promisepilot/react', {
        peerDependencies: { promisepilot: '>=0.2.0 <1', react: '>=18' },
      }),
      pkg('@promisepilot/redis', { dependencies: { promisepilot: 'workspace:^' } }),
      pkg('promisepilot'),
    ])
    expect(names(ordered)).toEqual([
      'promisepilot',
      '@promisepilot/otel',
      '@promisepilot/react',
      '@promisepilot/redis',
    ])
  })

  it('follows chains and ignores devDependencies, external and self references', () => {
    const ordered = orderPackages([
      pkg('c', { dependencies: { b: '1' }, devDependencies: { d: 'workspace:*' } }),
      pkg('b', { peerDependencies: { a: '1', b: '1', lodash: '4' } }),
      pkg('d', { devDependencies: { c: 'workspace:*' } }),
      pkg('a'),
    ])
    expect(names(ordered)).toEqual(['d', 'a', 'b', 'c'])
  })

  it('skips private packages', () => {
    const ordered = orderPackages([
      pkg('app', { private: true, dependencies: { promisepilot: 'workspace:*' } }),
      pkg('promisepilot'),
    ])
    expect(names(ordered)).toEqual(['promisepilot'])
  })

  it('skips a new package still at 0.0.0, before its first version PR', () => {
    const ordered = orderPackages([
      pkg('@promisepilot/otel', { version: '0.0.0', peerDependencies: { promisepilot: '1' } }),
      pkg('promisepilot'),
    ])
    expect(names(ordered)).toEqual(['promisepilot'])
  })

  it('throws on a cycle', () => {
    expect(() =>
      orderPackages([
        pkg('a', { dependencies: { b: '1' } }),
        pkg('b', { peerDependencies: { a: '1' } }),
      ]),
    ).toThrow('Dependency cycle between packages: a, b')
  })

  it('places every package after its workspace dependencies (property)', () => {
    // Random DAGs: package i may depend only on packages with a lower index, listed in any order.
    const dag = fc.integer({ min: 1, max: 8 }).chain((n) =>
      fc.tuple(
        fc.tuple(
          ...Array.from({ length: n }, (_, i) =>
            fc.subarray(Array.from({ length: i }, (_v, j) => `p${j}`)),
          ),
        ),
        fc.shuffledSubarray(
          Array.from({ length: n }, (_, i) => i),
          { minLength: n, maxLength: n },
        ),
      ),
    )
    fc.assert(
      fc.property(dag, ([depLists, order]) => {
        const list = order.map((i) =>
          pkg(`p${i}`, { peerDependencies: Object.fromEntries(depLists[i].map((d) => [d, '1'])) }),
        )
        const ordered = names(orderPackages(list))
        expect(ordered).toHaveLength(list.length)
        for (const p of list) {
          for (const d of Object.keys(p.manifest.peerDependencies)) {
            expect(ordered.indexOf(d)).toBeLessThan(ordered.indexOf(p.manifest.name))
          }
        }
      }),
    )
  })
})

const CHANGELOG = `# promisepilot

## 0.3.0

### Minor Changes

- abc1234: Add observers.

  - \`observeRetry\` reports attempts.

## 0.2.0

### Patch Changes

- def5678: Fix a leak.

## 0.1.0

- First release.
`

describe('skippedPackages', () => {
  it('lists the public packages still at 0.0.0', () => {
    expect(
      skippedPackages([
        pkg('promisepilot'),
        pkg('@promisepilot/migrate', { version: '0.0.0' }),
        pkg('promisepilot-workspace', { version: '0.0.0', private: true }),
      ]),
    ).toEqual([
      '@promisepilot/migrate@0.0.0: skipped (new package, waits for its first version PR)',
    ])
  })
})

describe('changelogSection', () => {
  it('returns the section of the given version without its heading', () => {
    expect(changelogSection(CHANGELOG, '0.3.0')).toBe(
      '### Minor Changes\n\n- abc1234: Add observers.\n\n  - `observeRetry` reports attempts.\n',
    )
    expect(changelogSection(CHANGELOG, '0.2.0')).toBe(
      '### Patch Changes\n\n- def5678: Fix a leak.\n',
    )
  })

  it('reads the last section to the end of the file', () => {
    expect(changelogSection(CHANGELOG, '0.1.0')).toBe('- First release.\n')
  })

  it('matches the version exactly and accepts CRLF line endings', () => {
    expect(() => changelogSection(CHANGELOG, '0.3')).toThrow('no "## 0.3" section')
    expect(changelogSection(CHANGELOG.replaceAll('\n', '\r\n'), '0.2.0')).toBe(
      '### Patch Changes\n\n- def5678: Fix a leak.\n',
    )
  })

  it('does not stop at deeper headings and throws on an empty section', () => {
    expect(changelogSection('## 1.0.0\n\n### Major\n\n#### Detail\n', '1.0.0')).toBe(
      '### Major\n\n#### Detail\n',
    )
    expect(() => changelogSection('## 1.0.0\n\n## 0.9.0\n- x\n', '1.0.0')).toThrow('is empty')
  })

  it('reads the real core changelog', () => {
    const real = readFileSync(
      new URL('../packages/promisepilot/CHANGELOG.md', import.meta.url),
      'utf8',
    )
    expect(changelogSection(real, '0.1.0')).toContain('First release (v0.1)')
  })
})

describe('assertNoWorkspaceProtocol', () => {
  it('passes a manifest with real ranges', () => {
    const manifest = JSON.stringify({ name: 'x', peerDependencies: { promisepilot: '>=0.2.0 <1' } })
    expect(() => assertNoWorkspaceProtocol(manifest, 'x')).not.toThrow()
  })

  it.each(['workspace:*', 'workspace:^', 'workspace:^0.2.0'])('rejects %s', (range) => {
    const manifest = JSON.stringify({ name: 'x', dependencies: { promisepilot: range } })
    expect(() => assertNoWorkspaceProtocol(manifest, '@promisepilot/x')).toThrow(
      '@promisepilot/x: the packed package.json still contains a "workspace:" range',
    )
  })
})

describe('tags', () => {
  it('tags every package <name>@<version>, and also knows the core v<version> tags', () => {
    expect(tagOf('@promisepilot/redis', '0.1.0')).toBe('@promisepilot/redis@0.1.0')
    expect(releaseTagsOf('promisepilot', '0.2.0')).toEqual(['promisepilot@0.2.0', 'v0.2.0'])
    expect(releaseTagsOf('@promisepilot/redis', '0.1.0')).toEqual(['@promisepilot/redis@0.1.0'])
  })
})

/** A fake `exec` answering from a table of `"cmd args"` → result, recording every call. */
function fakeRun(answers = {}) {
  const calls = []
  const run = (cmd, args, opts = {}) => {
    const line = [cmd, ...args].join(' ')
    calls.push({ line, cwd: opts.cwd })
    const answer = answers[line] ?? { ok: true, stdout: '' }
    if (opts.check && !answer.ok) throw new Error(`${line} failed`)
    return answer
  }
  return { run, calls }
}

describe('plan', () => {
  const missing = { ok: false, stdout: '' }

  it('checks publishing and releasing independently', () => {
    const { run } = fakeRun({
      'npm view promisepilot@0.2.0 version': { ok: true, stdout: '0.2.0\n' },
      'gh release view promisepilot@0.2.0': missing,
      'gh release view v0.2.0': missing,
      'npm view @promisepilot/redis@0.1.0 version': missing,
      'gh release view @promisepilot/redis@0.1.0': { ok: true, stdout: '' },
    })
    const steps = plan([pkg('promisepilot', { version: '0.2.0' }), pkg('@promisepilot/redis')], run)
    expect(steps.map(({ tag, publish, release }) => ({ tag, publish, release }))).toEqual([
      { tag: 'promisepilot@0.2.0', publish: false, release: true },
      { tag: '@promisepilot/redis@0.1.0', publish: true, release: false },
    ])
  })

  it('counts the core v<version> release as released and an empty npm view as unpublished', () => {
    const { run } = fakeRun({
      'npm view promisepilot@0.1.0 version': { ok: true, stdout: '' },
      'gh release view promisepilot@0.1.0': missing,
      'gh release view v0.1.0': { ok: true, stdout: '' },
    })
    const [step] = plan([pkg('promisepilot')], run)
    expect(step).toMatchObject({ publish: true, release: false })
  })
})

/** `pnpm pack --pack-destination <out>` writes a tarball named after the package. */
function packingRun(answers) {
  const fake = fakeRun(answers)
  const run = (cmd, args, opts) => {
    const result = fake.run(cmd, args, opts)
    if (cmd === 'pnpm' && args[0] === 'pack') writeFileSync(join(args[2], 'core-0.3.0.tgz'), '')
    if (cmd === 'gh' && args[1] === 'create') notes.push(readFileSync(args.at(-1), 'utf8'))
    return result
  }
  const notes = []
  return { run, calls: fake.calls, notes }
}

describe('execute', () => {
  let dir
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  function workspace() {
    dir = mkdtempSync(join(tmpdir(), 'release-test-'))
    mkdirSync(join(dir, 'core'))
    writeFileSync(join(dir, 'core', 'CHANGELOG.md'), CHANGELOG)
    return join(dir, 'core')
  }

  it('packs, checks and publishes the tarball, then tags and releases with the notes', () => {
    const coreDir = workspace()
    const { run, calls, notes } = packingRun()
    const logs = []
    const step = {
      dir: coreDir,
      name: 'promisepilot',
      version: '0.3.0',
      tag: 'promisepilot@0.3.0',
      publish: true,
      release: true,
    }
    execute([step], {
      run,
      sha: 'abc',
      readTarball: () => '{"name":"promisepilot"}',
      log: (s) => logs.push(s),
    })
    expect(calls.map((c) => c.line.replace(/\/\S*release-[^ ]*/g, '<tmp>'))).toEqual([
      'pnpm pack --pack-destination <tmp>',
      'npm publish <tmp>',
      'gh release create promisepilot@0.3.0 --target abc --title promisepilot@0.3.0 --notes-file <tmp>',
    ])
    expect(calls[0].cwd).toBe(coreDir)
    expect(calls[1].line).toMatch(/core-0\.3\.0\.tgz$/)
    expect(notes).toEqual([changelogSection(CHANGELOG, '0.3.0')])
    expect(logs).toEqual(['published promisepilot@0.3.0', 'released promisepilot@0.3.0'])
  })

  it('does not publish a tarball with workspace: ranges, and stops there', () => {
    const coreDir = workspace()
    const { run, calls } = packingRun()
    const step = {
      dir: coreDir,
      name: 'x',
      version: '0.3.0',
      tag: 'x@0.3.0',
      publish: true,
      release: true,
    }
    expect(() =>
      execute([step], {
        run,
        sha: 'abc',
        readTarball: () => '{"peerDependencies":{"p":"workspace:*"}}',
        log() {},
      }),
    ).toThrow('"workspace:"')
    expect(calls.map((c) => c.line.split(' ')[0])).toEqual(['pnpm'])
  })

  it('only releases a version that is already published', () => {
    const coreDir = workspace()
    const { run, calls } = packingRun()
    const step = {
      dir: coreDir,
      name: 'x',
      version: '0.2.0',
      tag: 'x@0.2.0',
      publish: false,
      release: true,
    }
    execute([step], { run, sha: 'abc', log() {} })
    expect(calls.map((c) => c.line.split(' ').slice(0, 3).join(' '))).toEqual(['gh release create'])
  })
})

describe('readPackages', () => {
  it('reads the workspace packages', () => {
    const root = new URL('..', import.meta.url).pathname
    expect(names(readPackages(root))).toContain('promisepilot')
  })
})
