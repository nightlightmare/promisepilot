import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { absolutize, generate, packages, repo, run, sections, site, sitePages } from './llms.mjs'
import { anchor, headings, stripBadges } from './markdown.mjs'

const fixture = `# 🧭 promisepilot

[![npm](https://img.shields.io/npm/v/promisepilot)](https://www.npmjs.com/package/promisepilot)
[![license](https://img.shields.io/npm/l/promisepilot)](https://example.com/LICENSE)

**Retry and timeouts around \`AbortSignal\`.** Zero dependencies.

## Why

You have helpers. They don't share cancellation.

## Only code

\`\`\`ts
# not a heading
// waits for the result
const x = 1
\`\`\`

## API

### \`promisepilot\`

Everything below, plus \`sleep\`.

### \`promisepilot/retry\`

#### \`retry(fn, opts?)\`

| a | b |

Calls \`fn\` until it resolves. More text.

### \`promisepilot/fetch\`

Exports \`createFetch\`. It is not re-exported from
\`promisepilot\`. See [Why](#why) and [the docs](./docs/guide.md).

## License

MIT
`

let dirs = []
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
  dirs = []
})

/** A repository with the fixture README, the four scoped packages and a docs folder. */
function repository() {
  const dir = mkdtempSync(join(tmpdir(), 'llms-'))
  dirs.push(dir)
  writeFileSync(join(dir, 'README.md'), fixture)
  mkdirSync(join(dir, 'docs'))
  writeFileSync(join(dir, 'docs/guide.md'), '# Guide\n')
  for (const name of packages) {
    mkdirSync(join(dir, 'packages', name), { recursive: true })
    writeFileSync(
      join(dir, 'packages', name, 'package.json'),
      JSON.stringify({ name: `@promisepilot/${name}`, description: `The ${name} package.` }),
    )
    writeFileSync(
      join(dir, 'packages', name, 'README.md'),
      `# @promisepilot/${name}\n\n[![npm](https://img.shields.io/npm/v/x)](https://npmjs.com)\n\nSee [the core](../../README.md) and [src](./).\n`,
    )
  }
  return pathToFileURL(`${dir}/`)
}

describe('anchor and headings', () => {
  it("follows GitHub's slug rule", () => {
    expect(anchor('`promisepilot/retry`')).toBe('promisepilotretry')
    expect(anchor('Concurrency + rate limit')).toBe('concurrency--rate-limit')
    expect(anchor('🧭 promisepilot')).toBe('-promisepilot')
    expect(anchor('From `p-debounce` and `p-throttle`')).toBe('from-p-debounce-and-p-throttle')
    expect(anchor('`dedupe` or `memoizeAsync`?')).toBe('dedupe-or-memoizeasync')
    expect(anchor('snake_case and **bold** [link](https://x.y)')).toBe('snake_case-and-bold-link')
  })

  it('numbers duplicates and skips headings in code', () => {
    const list = headings('# A\n\n## Usage\n\n```md\n## Usage\n```\n\n## Usage\n\n### Usage\n')
    expect(list.map((h) => [h.level, h.anchor])).toEqual([
      [1, 'a'],
      [2, 'usage'],
      [2, 'usage-1'],
      [3, 'usage-2'],
    ])
  })
})

describe('sections', () => {
  it('takes the first sentence of the first paragraph, skipping code, tables and deeper headings', () => {
    const list = sections(fixture)
    const by = Object.fromEntries(list.map((s) => [s.text, s.summary]))
    expect(by['Why']).toBe('You have helpers.')
    expect(by['`promisepilot/retry`']).toBe('Calls `fn` until it resolves.')
    expect(by['`promisepilot/fetch`']).toBe('Exports `createFetch`.')
    expect(list.some((s) => s.text === 'not a heading')).toBe(false)
  })

  it('falls back to the first code comment when a section has no prose', () => {
    expect(sections(fixture).find((s) => s.text === 'Only code')?.summary).toBe(
      'Waits for the result.',
    )
  })
})

describe('stripBadges', () => {
  it('drops badge lines and the blank line after them', () => {
    expect(stripBadges(fixture)).toMatch(/^# 🧭 promisepilot\n\n\*\*Retry/)
  })
})

describe('absolutize', () => {
  it('rewrites files to blob, folders to tree and anchors into the base', () => {
    const root = repository()
    const text = '[a](./docs/guide.md#x) [b](docs) [c](#why) [d](https://x.y) `[e](./nope)`'
    expect(absolutize(text, { root, dir: '', base: repo })).toBe(
      `[a](${repo}/blob/main/docs/guide.md#x) [b](${repo}/tree/main/docs) [c](${repo}#why) [d](https://x.y) \`[e](./nope)\``,
    )
    expect(absolutize('[c](#why)', { root, dir: '' })).toBe('[c](#why)')
  })

  it('resolves links relative to the file and leaves code blocks alone', () => {
    const root = repository()
    expect(absolutize('[r](../../README.md)', { root, dir: 'packages/otel' })).toBe(
      `[r](${repo}/blob/main/README.md)`,
    )
    expect(absolutize('```md\n[x](./missing.md)\n```', { root, dir: '' })).toContain('./missing')
  })

  it('fails on a missing path', () => {
    expect(() => absolutize('[x](./missing.md)', { root: repository(), dir: '' })).toThrow(
      /missing path: \.\/missing\.md/,
    )
  })
})

describe('generate', () => {
  it('writes the index and the full file', () => {
    const files = generate(repository())
    const index = files['llms.txt']
    expect(index).toMatch(/^# promisepilot\n\n> Retry and timeouts around `AbortSignal`\.\n/)
    expect(index).toContain(
      'Import from `promisepilot` or from a subpath (`promisepilot/retry`). `promisepilot/fetch` is not re-exported',
    )
    expect(index).toContain(
      `## API\n\n- [promisepilot](${repo}#promisepilot): Everything below, plus \`sleep\`.\n- [promisepilot/retry](${repo}#promisepilotretry)`,
    )
    expect(index).toContain(`## Guides\n\n- [Why](${repo}#why): You have helpers.\n- [Only code]`)
    expect(index).not.toContain('[License]')
    expect(index).toContain(
      `- [@promisepilot/migrate](${repo}/tree/main/packages/migrate#readme): The migrate package.`,
    )
    expect(index).toContain(`## Optional\n\n- [Docs site](${site}): ${sitePages[0].note}\n`)
    for (const page of sitePages)
      expect(index).toContain(`- [${page.title}](${site}${page.path}): `)
    expect(index).toContain(`- [All READMEs in one file, on the site](${site}llms-full.txt): `)
    const full = files['llms-full.txt']
    expect(full).not.toContain('img.shields.io')
    expect(full).toContain(`[the docs](${repo}/blob/main/docs/guide.md)`)
    expect(full).toContain(`[Why](#why)`)
    expect(full).toContain(
      `MIT\n\n# @promisepilot/otel\n\nSee [the core](${repo}/blob/main/README.md) and [src](${repo}/tree/main/packages/otel).\n\n# @promisepilot/redis`,
    )
    expect(full.indexOf('# @promisepilot/react')).toBeLessThan(
      full.indexOf('# @promisepilot/migrate'),
    )
  })
})

describe('run', () => {
  it('--check fails on a stale file and passes on a fresh one', () => {
    const root = repository()
    expect(run(root, { check: true })).toEqual({
      code: 1,
      message: 'llms.txt, llms-full.txt out of date: run node scripts/llms.mjs',
    })
    expect(run(root).code).toBe(0)
    expect(run(root, { check: true }).code).toBe(0)
    writeFileSync(new URL('llms-full.txt', root), 'stale')
    expect(run(root, { check: true }).message).toBe(
      'llms-full.txt out of date: run node scripts/llms.mjs',
    )
  })
})

describe('the real README', () => {
  const root = new URL('../', import.meta.url)

  it('every link in llms.txt into the README names one of its headings', () => {
    const anchors = new Set(
      headings(readFileSync(new URL('README.md', root), 'utf8')).map((h) => h.anchor),
    )
    const index = generate(root)['llms.txt']
    const links = [
      ...index.matchAll(/\]\(https:\/\/github\.com\/nightlightmare\/promisepilot#([^)]+)\)/g),
    ]
    expect(links.length).toBeGreaterThan(20)
    expect(links.map(([, id]) => id).filter((id) => !anchors.has(id))).toEqual([])
  })

  it('every link has a summary', () => {
    const lines = generate(root)['llms.txt'].split('\n')
    expect(lines.filter((l) => l.startsWith('- [') && l.endsWith(': '))).toEqual([])
  })
})
