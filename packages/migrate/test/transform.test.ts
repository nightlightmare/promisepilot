import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'vitest'
import { parserFor } from '../src/lib/context'
import { findTodos, TODO_MESSAGES, todoText } from '../src/lib/todo'
import type { FileRecord } from '../src/transform'
import { run } from './helpers'

const fixture = (name: string) =>
  readFileSync(join(import.meta.dirname, 'fixtures/p-debounce', name), 'utf8')

const temp = mkdtempSync(join(tmpdir(), 'migrate-transform-test-'))
afterAll(() => rmSync(temp, { recursive: true, force: true }))

describe('reporting', () => {
  test('each TODO goes to api.report with its line and to api.stats by kind', () => {
    const r = run('reference-fn.ts', fixture('reference-fn.input.ts'))
    const message = 'fn now gets an AbortSignal as an extra last argument'
    expect(r.reports).toEqual([
      expect.stringMatching(new RegExp(`^line 7: ${message}`)),
      expect.stringMatching(new RegExp(`^line 10: ${message}`)),
    ])
    expect(r.stats).toEqual({ 'TODO debounce-fn-signal': 2 })
  })

  test('promisepilotLog gets one JSON line per processed file', () => {
    const log = join(temp, 'files.jsonl')
    const files = [
      'inline-fn.input.js',
      'promise-after.input.ts',
      're-export.input.js',
      'dynamic-import.input.js',
      'dynamic-import.input.ts',
      'require-other.input.js',
      'require-other.input.ts',
      'no-p-debounce.input.js',
    ]
    for (const name of files) run(name, fixture(name), { promisepilotLog: log })
    const records: FileRecord[] = readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    expect(records.map((r) => r.file)).toEqual(files.slice(0, -1))
    expect(records[0]).toEqual({
      file: 'inline-fn.input.js',
      converted: ['p-debounce'],
      imported: [],
      todos: [],
    })
    expect(records[1]).toEqual({
      file: 'promise-after.input.ts',
      converted: ['p-debounce'],
      imported: ['p-debounce'],
      todos: [{ kind: 'debounce-after', line: 9 }],
    })
    for (const record of records.slice(2)) {
      expect(record.converted).toEqual([])
      expect(record.imported).toEqual(['p-debounce'])
    }
  })

  test('a source package left out of --only still reports it as imported', () => {
    const log = join(temp, 'others.jsonl')
    const source = [
      "import pDebounce from 'p-debounce'",
      "import pLimit from 'p-limit'",
      "import pThrottle from 'p-throttle'",
      'const limit = pLimit(1)',
      'export const d = pDebounce(pThrottle({ limit: 1, interval: 1 })(async () => 1), 1)',
      'export const l = limit(async () => 1)',
      '',
    ].join('\n')
    run('a.js', source, { only: 'p-debounce', promisepilotLog: log })
    const record = JSON.parse(readFileSync(log, 'utf8'))
    expect(record.converted).toEqual(['p-debounce'])
    expect(record.imported).toEqual(['p-limit', 'p-throttle'])
  })

  test('findTodos ignores TODO comments whose text was edited by hand', () => {
    const source = `//${todoText('re-export')}\n// TODO(promisepilot-migrate): fixed it myself\nx\n`
    expect(findTodos(source)).toEqual([{ kind: 're-export', line: 1 }])
  })
})

describe('options', () => {
  const source = fixture('inline-fn.input.js')
  const expected = fixture('inline-fn.output.js')

  test.each([
    ['all libraries by default', undefined, expected],
    ['a list that includes p-debounce', 'p-retry, p-debounce', expected],
    ['an array', ['p-debounce'], expected],
    ['a list without p-debounce: skipped', 'p-limit,p-retry', undefined],
    ['unknown names only: skipped', 'lodash', undefined],
  ])('only: %s', (_, only, output) => {
    expect(run('a.js', source, only === undefined ? {} : { only }).output).toBe(output)
  })

  test.each([
    [
      'p-limit',
      [
        "import pDebounce from 'p-debounce'",
        "import { createLimiter } from 'promisepilot'",
        'const limit = createLimiter({ concurrency: 2 })',
        'export const d = pDebounce(async () => limit.run(async () => 1), 1)',
      ],
      ['p-limit'],
    ],
    [
      'p-debounce',
      [
        "import { debounceAsync } from 'promisepilot'",
        "import pLimit from 'p-limit'",
        'const limit = pLimit(2)',
        'export const d = debounceAsync(async () => limit(async () => 1), 1)',
      ],
      ['p-debounce'],
    ],
  ])('only: %s converts that package and leaves the other', (only, lines, converted) => {
    const log = join(temp, `only-${only}.jsonl`)
    const both = [
      "import pDebounce from 'p-debounce'",
      "import pLimit from 'p-limit'",
      'const limit = pLimit(2)',
      'export const d = pDebounce(async () => limit(async () => 1), 1)',
      '',
    ].join('\n')
    expect(run('a.js', both, { only, promisepilotLog: log }).output).toBe([...lines, ''].join('\n'))
    const record = JSON.parse(readFileSync(log, 'utf8'))
    expect(record.converted).toEqual(converted)
  })

  test('only: each library converts only when listed', () => {
    const both = [
      "import pDebounce from 'p-debounce'",
      "import pRetry from 'p-retry'",
      'export const d = pDebounce(async () => pRetry(async () => 1), 1)',
      '',
    ].join('\n')
    const retried =
      "retry(async () => 1, { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })"
    const onlyRetry = run('a.js', both, { only: 'p-retry' }).output!
    expect(onlyRetry).toContain(`pDebounce(async () => ${retried}, 1)`)
    expect(onlyRetry).toContain("import { retry } from 'promisepilot'")
    const onlyDebounce = run('a.js', both, { only: 'p-debounce' }).output!
    expect(onlyDebounce).toContain('debounceAsync(async () => pRetry(async () => 1), 1)')
    expect(run('a.js', both).output).toContain(`debounceAsync(async () => ${retried}, 1)`)
  })

  test('promisepilotParser forces a parser (flow for a .js file)', () => {
    const flow =
      "// @flow\nimport pDebounce from 'p-debounce'\nconst d = pDebounce(async (q: string) => q, 1)\n"
    expect(run('a.js', flow, { promisepilotParser: 'flow' }).output).toBe(
      "// @flow\nimport { debounceAsync } from 'promisepilot'\nconst d = debounceAsync(async (q: string) => q, 1)\n",
    )
    expect(() => run('a.js', flow)).toThrow(/Unexpected token/)
  })

  test.each([
    ['a.ts', 'ts'],
    ['a.mts', 'ts'],
    ['a.cts', 'ts'],
    ['a.d.ts', 'ts'],
    ['a.tsx', 'tsx'],
    ['a.js', 'babel'],
    ['a.jsx', 'babel'],
    ['a.mjs', 'babel'],
    ['a.cjs', 'babel'],
  ])('parser by extension: %s → %s', (path, parser) => {
    expect(parserFor(path)).toBe(parser)
  })
})

describe('promisepilot imports', () => {
  test('a default or type specifier in the existing import is not reused', () => {
    const source = [
      "import pp, { type debounceAsync } from 'promisepilot'",
      "import pDebounce from 'p-debounce'",
      'export const d = pDebounce(async () => pp, 1)',
      '',
    ].join('\n')
    expect(run('a.ts', source).output).toBe(
      [
        "import pp, { type debounceAsync, debounceAsync as pilotDebounceAsync } from 'promisepilot'",
        'export const d = pilotDebounceAsync(async () => pp, 1)',
        '',
      ].join('\n'),
    )
  })

  test('an existing destructured require keeps its other entries', () => {
    const source = [
      "const { retry: r, ...rest } = require('promisepilot')",
      "const pDebounce = require('p-debounce')",
      'module.exports = [r, rest, pDebounce(async () => 1, 1)]',
      '',
    ].join('\n')
    expect(run('a.js', source).output).toBe(
      [
        "const { retry: r, debounceAsync, ...rest } = require('promisepilot')",
        'module.exports = [r, rest, debounceAsync(async () => 1, 1)]',
        '',
      ].join('\n'),
    )
  })

  test('a require with double quotes gets a double-quoted promisepilot require', () => {
    const source =
      'const pDebounce = require("p-debounce");\nmodule.exports = pDebounce.promise(f);\n'
    expect(run('a.js', source).output).toBe(
      'const { dedupe } = require("promisepilot");\nmodule.exports = dedupe(f, { key: () => "" });\n',
    )
  })
})

test('the package README documents every TODO kind with its exact message', () => {
  const readme = readFileSync(join(import.meta.dirname, '../README.md'), 'utf8')
  const rows = new Map(
    [...readme.matchAll(/^\| `([\w-]+)` +\| (.+?) +\|/gm)].map((m) => [m[1], m[2]]),
  )
  for (const [kind, message] of Object.entries(TODO_MESSAGES)) expect(rows.get(kind)).toBe(message)
})
