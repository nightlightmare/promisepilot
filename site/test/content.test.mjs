import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { block, links, render, REPO, section, snippet } from '../content.mjs'

const dir = mkdtempSync(join(tmpdir(), 'site-content-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const root = pathToFileURL(`${dir}/`)

writeFileSync(
  join(dir, 'README.md'),
  `# Title

## Why

Because. See [Comparison](#comparison).

\`\`\`md
## Not a heading
\`\`\`

### Detail

More.

## Comparison

<!-- table:start -->

| a | b |
| - | - |
| 1 | 2 |

<!-- table:end -->
`,
)
mkdirSync(join(dir, 'docs'))
writeFileSync(join(dir, 'docs/benchmarks.md'), '# Benchmarks\n\n## Results\n')
mkdirSync(join(dir, 'packages/otel'), { recursive: true })
writeFileSync(join(dir, 'packages/otel/README.md'), '# otel\n\n## Usage\n')
writeFileSync(
  join(dir, 'demo.ts'),
  "import { x } from 'y'\n\n  // #region snippet\n  const a = 1\n\n  if (a) {\n    x(a)\n  }\n  // #endregion snippet\n",
)
writeFileSync(join(dir, 'none.ts'), 'const a = 1\n// #endregion snippet\n')
writeFileSync(join(dir, 'empty.ts'), '// #region snippet\n\n// #endregion snippet\n')

describe('section', () => {
  it('returns the heading and everything up to the next heading of its level', () => {
    expect(section('README.md', 'Why', root)).toBe(
      '## Why\n\nBecause. See [Comparison](#comparison).\n\n```md\n## Not a heading\n```\n\n### Detail\n\nMore.',
    )
    expect(section('README.md', 'Detail', root)).toBe('### Detail\n\nMore.')
  })

  it('fails with the file and heading when the heading is missing', () => {
    expect(() => section('README.md', 'Nope', root)).toThrow('README.md: no heading "Nope"')
    expect(() => section('README.md', 'Not a heading', root)).toThrow(/no heading/)
  })
})

describe('block', () => {
  it('returns the text between the markers', () => {
    expect(block('README.md', 'table', root)).toBe('| a | b |\n| - | - |\n| 1 | 2 |')
  })

  it('fails with the file and name when a marker is missing', () => {
    expect(() => block('README.md', 'more-from', root)).toThrow(
      'README.md: no block "more-from" (markers missing)',
    )
  })
})

describe('links', () => {
  it('rewrites files to blob and folders to tree URLs', () => {
    expect(links('[b](./docs/benchmarks.md) [o](packages/otel/)', 'README.md', { root })).toBe(
      `[b](${REPO}/blob/main/docs/benchmarks.md) [o](${REPO}/tree/main/packages/otel)`,
    )
  })

  it('resolves paths relative to the source file', () => {
    expect(links('[r](../../README.md#why)', 'packages/otel/README.md', { root })).toBe(
      `[r](${REPO}#why)`,
    )
  })

  it('fails on a missing path', () => {
    expect(() => links('[x](./docs/missing.md)', 'README.md', { root })).toThrow(
      '.: link to a missing path: ./docs/missing.md',
    )
  })

  it('points README anchors at GitHub unless the heading is on the page', () => {
    expect(links('[c](#comparison)', 'README.md', { root })).toBe(`[c](${REPO}#comparison)`)
    expect(links('## Comparison\n\n[c](#comparison)', 'README.md', { root })).toBe(
      '## Comparison\n\n[c](#comparison)',
    )
    expect(links('[u](#usage)', 'packages/otel/README.md', { root })).toBe(
      `[u](${REPO}/blob/main/packages/otel/README.md#usage)`,
    )
  })

  it('fails on a missing anchor, also in a linked file', () => {
    expect(() => links('[x](#nope)', 'README.md', { root })).toThrow(
      'README.md: no heading with the anchor #nope',
    )
    expect(() => links('[x](docs/benchmarks.md#nope)', 'README.md', { root })).toThrow(
      'docs/benchmarks.md: no heading with the anchor #nope',
    )
    expect(links('[r](docs/benchmarks.md#results)', 'README.md', { root })).toBe(
      `[r](${REPO}/blob/main/docs/benchmarks.md#results)`,
    )
  })

  it('keeps external links, site paths and code', () => {
    const text = '[a](https://x.y) [b](/promisepilot/) `[c](./nope)`'
    expect(links(text, 'README.md', { root })).toBe(text)
  })
})

describe('render', () => {
  it("gives headings GitHub's anchors, highlights code and wraps tables", () => {
    const html = render(
      '## `promisepilot/retry`\n\n## Usage\n\n## Usage\n\n```ts\nconst x = 1\n```\n\n| a |\n| - |\n| 1 |\n',
    )
    expect(html).toContain('<h2 id="promisepilotretry"><code>promisepilot/retry</code></h2>')
    expect(html).toContain('<h2 id="usage-1">Usage</h2>')
    expect(html).toContain('class="shiki shiki-themes github-light github-dark-default"')
    expect(html).toMatch(/<div class="table" tabindex="0"><table>/)
  })

  it('captions tables with the heading before them and scopes header cells', () => {
    const html = render(
      '| x |\n| - |\n| 0 |\n\n### `AbortSignal` support\n\n| a | b |\n| - | -: |\n| 1² | 2 |\n\nMore.\n\n| c |\n| - |\n| 3 |\n',
    )
    const tables = html.split('<table>').slice(1)
    expect(tables).toHaveLength(3)
    expect(tables[0]).not.toContain('<caption>')
    expect(tables[1]).toContain('<caption><code>AbortSignal</code> support</caption>')
    expect(tables[1]).toContain('<th scope="col">a</th><th scope="col" align="right">b</th>')
    expect(tables[1]).toContain('<td>1²</td><td align="right">2</td>')
    expect(tables[2]).toContain('<caption><code>AbortSignal</code> support, table 2</caption>')
  })

  it("replaces github-light's low-contrast orange", () => {
    const html = render('```ts\nfunction f(a: number) {}\n```').toLowerCase()
    expect(html).not.toContain('#e36209')
    expect(html).toContain('#bc4c00')
  })

  it('renders code in an unknown language as plain text', () => {
    expect(render('```brainfuck\n+++\n```')).toContain('+++')
  })
})

describe('snippet', () => {
  it('returns the region without its common indentation', () => {
    expect(snippet('demo.ts', root)).toBe('const a = 1\n\nif (a) {\n  x(a)\n}')
  })

  it('fails when the region is missing or empty', () => {
    expect(() => snippet('none.ts', root)).toThrow('none.ts: no "// #region snippet" region')
    expect(() => snippet('empty.ts', root)).toThrow('empty.ts: the snippet region is empty')
  })
})
