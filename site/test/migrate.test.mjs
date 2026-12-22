import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { examples, fixturePair, migratePage, releaseNotice, SOURCES } from '../migrate.mjs'

const TODO = 'TODO(promisepilot-migrate)'
const dir = mkdtempSync(join(tmpdir(), 'site-migrate-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('examples manifest', () => {
  const list = examples()

  it('resolves every entry to an existing input/output pair', () => {
    expect(list.length).toBeGreaterThanOrEqual(10)
    for (const e of list) {
      expect(e.input.length).toBeGreaterThan(0)
      expect(e.output.length).toBeGreaterThan(0)
      expect(e.input).not.toBe(e.output)
    }
    expect(new Set(list.map((e) => e.fixture)).size).toBe(list.length)
  })

  it('covers every source package at least twice', () => {
    for (const source of SOURCES)
      expect(list.filter((e) => e.library === source).length).toBeGreaterThanOrEqual(2)
  })

  it('has at least two outputs with a TODO, a CommonJS file and a React component', () => {
    expect(list.filter((e) => e.output.includes(TODO)).length).toBeGreaterThanOrEqual(2)
    expect(list.some((e) => e.input.includes('require('))).toBe(true)
    expect(list.some((e) => e.lang === 'tsx')).toBe(true)
    expect(list.map((e) => e.fixture)).toContain('p-retry/defaults')
  })

  it('fails on a missing, ambiguous or malformed fixture', () => {
    expect(() => fixturePair('p-retry/nope')).toThrow('matches 0 inputs')
    // dynamic-import exists as .js and .ts.
    expect(() => fixturePair('p-debounce/dynamic-import')).toThrow('matches 2 inputs')
    // mention-only has no output (the codemod leaves it unchanged).
    expect(() => fixturePair('p-debounce/mention-only')).toThrow('has no mention-only.output.js')
    expect(() => fixturePair('p-nope/x')).toThrow('no fixtures for "p-nope"')
    expect(() => fixturePair('p-retry')).toThrow('bad fixture')
  })
})

describe('release notice', () => {
  const text =
    'Intro.\n\n```sh\nnpx @promisepilot/migrate src\n```\n\nThen:\n\n```sh\nnpx @promisepilot/migrate --dry src\n```\n\n```sh\nnpm i promisepilot\n```\n'

  it('replaces the npx commands while the version is 0.0.0', () => {
    const out = releaseNotice(text, '0.0.0')
    expect(out).toContain(
      '> Not released on npm yet: `npx @promisepilot/migrate` will work from version 0.1.0.',
    )
    expect(out.match(/Not released/g)).toHaveLength(1)
    expect(out).not.toContain('npx @promisepilot/migrate src')
    expect(out).not.toContain('--dry')
    expect(out).toContain('npm i promisepilot')
    expect(releaseNotice(text, '0.0.0', { notice: false })).not.toContain('Not released')
  })

  it('leaves them from 0.1.0 on', () => {
    expect(releaseNotice(text, '0.1.0')).toBe(text)
  })
})

describe('migration page', () => {
  it('has the run section, every example and the manual notes', () => {
    const { markdown, html } = migratePage()
    expect(markdown).toMatch(
      /^# Migrate from p-retry, p-limit, p-throttle and p-debounce to promisepilot\n\n## Run it\n\nA codemod that moves code/,
    )
    expect(markdown).toContain('## Options')
    expect(markdown).not.toContain('img.shields.io')
    expect(markdown).toContain('### `p-retry/defaults`')
    expect(markdown).toContain(
      "Before (`defaults.input.js`):\n\n```js\nimport pRetry from 'p-retry'",
    )
    expect(markdown).toContain('## By hand')
    expect(markdown).toContain('### From `p-queue`')
    expect(markdown).not.toContain('## Migrating')
    expect(html.match(/<div class="pair">/g)).toHaveLength(examples().length)
    expect(html.match(/<h1/g)).toHaveLength(1)
    // shiki makes every code block focusable, so it scrolls by keyboard.
    expect(html.match(/<pre /g)?.length).toBe(html.match(/<pre [^>]*tabindex="0"/g)?.length)
  })

  it('shows the npx command or the notice by the codemod version', () => {
    const root = pathToFileURL(`${dir}/`)
    const fixtures = join(dir, 'packages/migrate/test/fixtures/p-retry')
    mkdirSync(fixtures, { recursive: true })
    mkdirSync(join(dir, 'site'))
    writeFileSync(join(fixtures, 'a.input.js'), "import pRetry from 'p-retry'\n")
    writeFileSync(join(fixtures, 'a.output.js'), "import { retry } from 'promisepilot'\n")
    writeFileSync(
      join(dir, 'site/migrate-examples.json'),
      JSON.stringify([{ fixture: 'p-retry/a', caption: 'One.' }]),
    )
    writeFileSync(
      join(dir, 'packages/migrate/README.md'),
      '# @promisepilot/migrate\n\nA codemod.\n\n```sh\nnpx @promisepilot/migrate src\n```\n\n## Options\n\nNone.\n',
    )
    writeFileSync(
      join(dir, 'README.md'),
      '# x\n\n## Migrating\n\n```sh\nnpx @promisepilot/migrate src\n```\n\nNotes.\n\n## License\n',
    )
    const page = (v) => {
      writeFileSync(join(dir, 'packages/migrate/package.json'), JSON.stringify({ version: v }))
      return migratePage({ root }).markdown
    }
    expect(page('0.0.0').match(/Not released on npm yet/g)).toHaveLength(1)
    expect(page('0.0.0')).not.toContain('npx @promisepilot/migrate src')
    expect(page('0.1.0')).not.toContain('Not released')
    expect(page('0.1.0').match(/npx @promisepilot\/migrate src/g)).toHaveLength(2)
    expect(page('0.1.0')).not.toContain('## License')
  })
})
