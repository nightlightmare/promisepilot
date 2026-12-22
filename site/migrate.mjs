// The migration page (docs/design/promo.md Q13): how to run @promisepilot/migrate (its README's
// intro and options), before/after examples read from the codemod's test fixtures (listed in
// site/migrate-examples.json, so every example is a pair the codemod's tests check), and the
// README's "Migrating" notes for what the codemod does not cover. Nothing is copied.
import { readdirSync } from 'node:fs'
import { stripBadges } from '../scripts/markdown.mjs'
import { links, read, ROOT, render, section } from './content.mjs'

export const migrateTitle =
  'Migrate from p-retry, p-limit, p-throttle and p-debounce to promisepilot'

export const migrateDescription =
  'Move code from p-retry, p-limit, p-throttle and p-debounce to promisepilot with the @promisepilot/migrate codemod: how to run it, before/after examples from its tests, and the manual steps for p-queue, p-map, p-timeout and delay.'

/** The codemod's source packages; the examples cover each. */
export const SOURCES = ['p-retry', 'p-limit', 'p-throttle', 'p-debounce']

const FIXTURES = 'packages/migrate/test/fixtures'

/** Highlighting language by fixture extension. */
const LANGS = {
  js: 'js',
  cjs: 'js',
  mjs: 'js',
  jsx: 'tsx',
  ts: 'ts',
  cts: 'ts',
  mts: 'ts',
  tsx: 'tsx',
}

/**
 * A manifest entry's input/output pair. Fails when the pair is missing or ambiguous.
 *
 * @param {string} fixture `<library>/<case>`, e.g. `p-retry/defaults`
 * @param {URL} [root]
 * @returns {{ library: string, name: string, lang: string, input: string, output: string,
 *   inputFile: string, outputFile: string }}
 */
export function fixturePair(fixture, root = ROOT) {
  const [library = '', name = '', ...rest] = fixture.split('/')
  if (!library || !name || rest.length)
    throw new Error(`site/migrate-examples.json: bad fixture "${fixture}"`)
  let files = []
  try {
    files = readdirSync(new URL(`${FIXTURES}/${library}/`, root))
  } catch {
    throw new Error(`site/migrate-examples.json: no fixtures for "${library}"`)
  }
  const inputs = files.filter((f) => f.startsWith(`${name}.input.`))
  if (inputs.length !== 1)
    throw new Error(
      `site/migrate-examples.json: "${fixture}" matches ${inputs.length} inputs in ${FIXTURES}/${library}/, need exactly one`,
    )
  const ext = inputs[0].slice(`${name}.input.`.length)
  const outputFile = `${name}.output.${ext}`
  if (!files.includes(outputFile))
    throw new Error(`site/migrate-examples.json: "${fixture}" has no ${outputFile}`)
  const lang = LANGS[ext]
  if (!lang) throw new Error(`site/migrate-examples.json: "${fixture}": unknown extension .${ext}`)
  const path = `${FIXTURES}/${library}/`
  return {
    library,
    name,
    lang,
    inputFile: inputs[0],
    outputFile,
    input: read(path + inputs[0], root).trimEnd(),
    output: read(path + outputFile, root).trimEnd(),
  }
}

/**
 * The example manifest, each entry with its fixture pair.
 *
 * @param {URL} [root]
 */
export function examples(root = ROOT) {
  const list = JSON.parse(read('site/migrate-examples.json', root))
  if (!Array.isArray(list) || !list.length)
    throw new Error('site/migrate-examples.json: expected a non-empty array')
  return list.map((entry) => {
    const keys = Object.keys(entry).toSorted().join(',')
    if (keys !== 'caption,fixture' || typeof entry.fixture !== 'string' || !entry.caption?.trim())
      throw new Error(
        `site/migrate-examples.json: each entry is { "fixture": "<lib>/<case>", "caption": "…" }, got ${JSON.stringify(entry)}`,
      )
    return { ...entry, ...fixturePair(entry.fixture, root) }
  })
}

const NPX = /```sh\n(?:(?!```)[\s\S])*npx @promisepilot\/migrate(?:(?!```)[\s\S])*```/g

/**
 * While the codemod is unreleased (`version` 0.0.0), its `npx` code blocks give way to a notice:
 * the first becomes the notice, later ones are dropped.
 *
 * @param {string} markdown
 * @param {string} version `packages/migrate/package.json` version
 * @param {{ notice?: boolean }} [options] `notice: false` drops every block (the notice is
 *   already on the page)
 */
export function releaseNotice(markdown, version, { notice = true } = {}) {
  if (version !== '0.0.0') return markdown
  let first = notice
  return markdown
    .replace(NPX, () => {
      if (!first) return ''
      first = false
      return '> Not released on npm yet: `npx @promisepilot/migrate` will work from version 0.1.0.'
    })
    .replace(/\n{3,}/g, '\n\n')
}

const fence = (lang, code) => `\`\`\`${lang}\n${code}\n\`\`\``

/** One example as Markdown (index.md) and HTML (side by side on wide screens). */
function example(e) {
  const heading = `### \`${e.library}/${e.name}\``
  const markdown = [
    heading,
    e.caption,
    `Before (\`${e.inputFile}\`):`,
    fence(e.lang, e.input),
    `After (\`${e.outputFile}\`):`,
    fence(e.lang, e.output),
  ].join('\n\n')
  const side = (label, file, code) =>
    `<div><p class="label">${label} <code>${file}</code></p>\n${render(fence(e.lang, code))}</div>`
  const html = `${render(heading)}${render(e.caption)}<div class="pair">
${side('Before', e.inputFile, e.input)}
${side('After', e.outputFile, e.output)}
</div>\n`
  return { markdown, html }
}

/**
 * The migration page: its Markdown (also index.md) and HTML.
 *
 * @param {{ root?: URL }} [options]
 */
export function migratePage({ root = ROOT } = {}) {
  const file = 'packages/migrate/README.md'
  const { version } = JSON.parse(read('packages/migrate/package.json', root))
  const readme = stripBadges(read(file, root))
  const intro = readme.slice(0, readme.indexOf('\n## ')).split('\n').slice(1).join('\n').trim()
  const options = section(file, 'Options', root)
  const migrating = section('README.md', 'Migrating', root).split('\n').slice(1).join('\n').trim()

  const run = links(
    releaseNotice([`# ${migrateTitle}`, '## Run it', intro, options].join('\n\n'), version),
    file,
    { root },
  )
  const examplesIntro = links(
    [
      '## Examples',
      `Each example is a fixture pair from the codemod's tests ([\`${FIXTURES}/\`](${FIXTURES}/)): the input, and the output the codemod must write for it.`,
    ].join('\n\n'),
    'README.md',
    { root },
  )
  const parts = examples(root).map(example)
  const byHand = links(
    releaseNotice(
      [
        '## By hand',
        'The codemod does not cover `p-queue` or bottleneck, nor `p-map`, `p-timeout` and `delay`. The README maps them, and lists what differs for the converted packages:',
        migrating,
      ].join('\n\n'),
      version,
      { notice: false },
    ),
    'README.md',
    { root },
  )
  const markdown = [run, examplesIntro, ...parts.map((p) => p.markdown), byHand].join('\n\n')
  const html = [
    render(run),
    render(examplesIntro),
    ...parts.map((p) => p.html),
    render(byHand),
  ].join('\n')
  return { markdown, html }
}
