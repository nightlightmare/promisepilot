import { describe, expect, it } from 'vitest'
import { renderDetails, renderReadme } from './render.mjs'

const NOTE = '`lib-b` takes no signal.'
const data = {
  node: '24',
  versions: { 'lib-a': '1.0.0', 'lib-b': '2.0.0' },
  sizes: { a: 1234, b: 500, 'b/light': 250 },
  entries: { a: { import: 'x', from: 'lib-a' } },
  entrySource: (e) => `import ${e.import} from '${e.from}'\nconsole.log(x)\n`,
  constants: { WAIT: 500, ABORT_AT: 50, OPERATIONS: 10_000 },
  libraries: [
    {
      id: 'a',
      job: 'Concurrency',
      name: '`lib-a`',
      size: ['a'],
      signal: 'call',
      operation: '`a(fn, { signal })`',
      waiting: {},
      listeners: () => {},
      composition: { family: '`lib-a`' },
    },
    {
      id: 'b',
      job: 'Concurrency',
      name: '`lib-b`',
      size: ['b', 'b/light'],
      signal: 'none',
      operation: '`b(fn)`',
      note: NOTE,
    },
    {
      id: 'b2',
      job: 'Rate limit',
      name: '`lib-b`',
      size: ['b', 'b/light'],
      signal: 'none',
      operation: '`b(fn)`',
      note: NOTE,
    },
  ],
  results: {
    a: {
      waiting: { rejectsEarly: true, skipped: true, nextRuns: false, pass: false },
      listeners: { added: 3, removed: 1, left: 2 },
      composition: { stopsBackoff: true, stopsQueued: false, stopsRunning: true, passed: 2 },
    },
    b: {},
    b2: {},
  },
}

describe('renderReadme', () => {
  const readme = renderReadme(data)

  it('prints measured cells, and "—" where the library takes no signal', () => {
    expect(readme).toMatch(
      /\| Concurrency \| `lib-a` +\| +1\.23 kB \| per call +\| +✗ +\| +2 \| +2\/3 +\|/,
    )
    expect(readme).toMatch(/\| `lib-b` +\| 0\.50 kB \(light: 0\.25 kB\) \| no¹ +\| +— +\| +— \|/)
  })

  it('numbers each note once, in row order', () => {
    expect(readme.match(/no¹/g)).toHaveLength(2)
    expect(readme).toContain(`¹ ${NOTE}`)
    expect(readme).not.toContain('²')
  })

  it('prints the versions and the Node major version', () => {
    expect(readme).toContain('Node 24; `lib-a` 1.0.0, `lib-b` 2.0.0;')
  })

  it('is deterministic', () => {
    expect(renderReadme(data)).toBe(readme)
    expect(renderDetails(data)).toBe(renderDetails(data))
  })
})

describe('renderDetails', () => {
  const details = renderDetails(data)

  it('has a method and a table per column, and the notes', () => {
    for (const heading of ['Size', '`AbortSignal`', 'Abort while waiting', 'Listeners left']) {
      expect(details).toContain(`### ${heading}`)
    }
    expect(details).toContain("`import x from 'lib-a'; console.log(x)`")
    expect(details).toMatch(/\| `lib-a` +\| +✓ +\| +✗ +\| +✓ +\| +2\/3 +\|/)
    expect(details).toContain('Not measured (no signal): `lib-b`¹.')
    expect(details).toContain(`¹ ${NOTE}`)
  })
})
