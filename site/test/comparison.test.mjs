import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import {
  benchmarksPage,
  benchmarksTitle,
  comparisonMeta,
  comparisonPage,
  comparisonTitle,
  KNOWN,
  libraries,
} from '../comparison.mjs'
import { block, render } from '../content.mjs'

const dir = mkdtempSync(join(tmpdir(), 'site-comparison-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const root = pathToFileURL(`${dir}/`)

const readme = (size) => `# promisepilot

## Comparison

Intro, scenarios in [\`compare/\`](./packages/promisepilot/bench/compare/).

<!-- comparison:start -->
<!-- Generated; do not edit by hand. -->

| Job   | Library              | Size      |
| ----- | -------------------- | --------: |
| Retry | promisepilot \`retry\` | ${size} |
| Retry | \`p-retry\`            | 1.76 kB   |
| Queue | \`bottleneck\`         | 14.61 kB  |

Details: [docs/benchmarks.md](./docs/benchmarks.md#comparison).
<!-- comparison:end -->

## License
`

const benchmarks = `# Benchmarks

Method.

## Results (v1)

### 100k micro-tasks

| Library | ms |
| ------- | -: |
| a       |  1 |

## Comparison

Generated, see [ADR 42](./adr/0042.md).

<!-- comparison:start -->
<!-- Generated; do not edit by hand. -->

### Size

[\`size.mjs\`](../packages/promisepilot/bench/compare/size.mjs) measures.

| Entry | min+gzip |
| ----- | -------: |
| retry |  1.21 kB |

### Notes

¹ A note.
<!-- comparison:end -->
`

mkdirSync(join(dir, 'docs/adr'), { recursive: true })
mkdirSync(join(dir, 'packages/promisepilot/bench/compare'), { recursive: true })
writeFileSync(join(dir, 'packages/promisepilot/bench/compare/size.mjs'), '')
writeFileSync(join(dir, 'docs/adr/0042.md'), '# ADR 42\n')
writeFileSync(join(dir, 'docs/benchmarks.md'), benchmarks)
writeFileSync(join(dir, 'README.md'), readme('1.21 kB'))

describe('comparison title', () => {
  it("lists the README block's libraries in a fixed order", () => {
    expect(libraries(block('README.md', 'comparison', root))).toEqual(['p-retry', 'bottleneck'])
    expect(comparisonTitle(['bottleneck', 'p-retry'])).toBe(
      'promisepilot vs p-retry and bottleneck',
    )
    expect(comparisonTitle(['p-limit'])).toBe('promisepilot vs p-limit')
  })

  it('fails on a library it does not know, or none', () => {
    expect(() => comparisonTitle(['p-retry', 'cockatiel'])).toThrow(
      'README.md comparison block names cockatiel',
    )
    expect(() => comparisonTitle([])).toThrow('names no library')
    expect(() => libraries('| a |\n| - |\n| 1 |')).toThrow('no "Library" column')
  })

  it("the real title's list equals the libraries in the README's block", () => {
    const named = libraries(block('README.md', 'comparison'))
    const { title, description } = comparisonMeta()
    const listed = title
      .replace('promisepilot vs ', '')
      .split(/, | and /)
      .toSorted()
    expect(listed).toEqual(named.toSorted())
    expect(listed).toEqual(KNOWN.toSorted())
    expect(description).toMatch(
      /^promisepilot vs .*: size, AbortSignal support, aborts while waiting, leaked listeners and composition, measured on every commit\.$/,
    )
  })
})

describe('comparison page', () => {
  it('is built from the two blocks, the README intro and the method, dated by the commit', () => {
    const page = comparisonPage({ sha: 'abcdef0123456789', date: '2026-12-01', root })
    expect(page).toMatch(/^# promisepilot vs p-retry and bottleneck\n\nIntro, scenarios in/)
    expect(page).toContain(
      '[`compare/`](https://github.com/nightlightmare/promisepilot/tree/main/packages/promisepilot/bench/compare)',
    )
    expect(page).toContain('## Summary\n\n| Job   | Library')
    expect(page).toContain('## Details\n\n### Size')
    expect(page).toContain(
      '(https://github.com/nightlightmare/promisepilot/blob/main/packages/promisepilot/bench/compare/size.mjs)',
    )
    expect(page).toContain('¹ A note.')
    expect(page).toContain('```sh\npnpm --filter promisepilot compare\n```')
    expect(page).toContain(
      'Measured by CI at commit [`abcdef0`](https://github.com/nightlightmare/promisepilot/commit/abcdef0123456789) (2026-12-01).',
    )
    expect(page).not.toContain('<!--')
    expect(page).not.toContain('## License')
    expect(comparisonPage({ root })).toContain('Measured by CI on every commit.')
  })

  it('follows a number edited in the README block', () => {
    expect(comparisonPage({ root })).toContain('| 1.21 kB |')
    writeFileSync(join(dir, 'README.md'), readme('9.99 kB'))
    try {
      expect(comparisonPage({ root })).toContain('| 9.99 kB |')
      expect(comparisonPage({ root })).not.toContain('| 1.21 kB |')
    } finally {
      writeFileSync(join(dir, 'README.md'), readme('1.21 kB'))
    }
  })

  it('renders every table with a caption and scoped header cells', () => {
    const html = render(comparisonPage({ root }))
    expect(html.match(/<table>/g)).toHaveLength(2)
    expect(html.match(/<caption>/g)).toHaveLength(2)
    expect(html).toContain('<caption>Summary</caption>')
    expect(html).toContain('<caption>Size</caption>')
    expect(html).toContain('<th scope="col">Job</th>')
  })
})

describe('benchmarks page', () => {
  it('is docs/benchmarks.md with its comparison replaced by a link to the comparison page', () => {
    const page = benchmarksPage({ base: '/promisepilot/', root })
    expect(page).toMatch(new RegExp(`^# ${benchmarksTitle}\n\nMethod.`))
    expect(page).toContain('## Results (v1)\n\n### 100k micro-tasks')
    expect(page).toContain('[comparison page](/promisepilot/comparison/)')
    expect(page).not.toContain('### Size')
    expect(page).not.toContain('ADR 42')
  })

  it('keeps every recorded result of the real file', () => {
    const page = benchmarksPage({ base: '/promisepilot/' })
    expect(page).toContain('## Results (stage 4, with bottleneck)')
    expect(page).toContain('## Results (v0.4)')
    expect(page).toContain('Node v24.23.0, linux/x64')
    expect(page).toContain('pnpm --filter promisepilot bench')
    expect(page).not.toContain('comparison:start')
  })
})
