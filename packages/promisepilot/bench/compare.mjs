// The comparison with p-* and bottleneck (spec §6.5, ADR 42): `pnpm --filter promisepilot compare`
// builds `dist`, measures size, AbortSignal support, abort while waiting, listeners left and
// composition for every library of bench/compare/libraries.mjs, and prints the README block and the
// docs/benchmarks.md block.
//   --write  replaces the blocks between <!-- comparison:start --> and <!-- comparison:end -->
//   --check  exits 1 when either file differs from the output (CI)
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { libraries, sizeEntries } from './compare/libraries.mjs'
import { replaceBlock, staleFiles } from './compare/markdown.mjs'
import { renderDetails, renderReadme } from './compare/render.mjs'
import * as scenarios from './compare/scenarios.mjs'
import { entrySource, measureSizes } from './compare/size.mjs'

const { values: args } = parseArgs({
  options: { write: { type: 'boolean' }, check: { type: 'boolean' } },
})

const root = new URL('../../../', import.meta.url)
const pkgDir = new URL('../', import.meta.url)
const readJson = (url) => JSON.parse(readFileSync(url, 'utf8'))

const packages = [...new Set(libraries.map((lib) => lib.package).filter(Boolean))].toSorted()
const versions = Object.fromEntries(
  packages.map((name) => [
    name,
    readJson(new URL(`node_modules/${name}/package.json`, pkgDir)).version,
  ]),
)

const sizes = measureSizes(sizeEntries)

// Timed scenarios run side by side (each has its own timers and signals, and margins ten times the
// abort delay); the listener counts patch AbortSignal.prototype, so they run one at a time.
const results = Object.fromEntries(libraries.map((lib) => [lib.id, {}]))
await Promise.all(
  libraries.flatMap((lib) => [
    lib.waiting && scenarios.abortWhileWaiting(lib).then((r) => (results[lib.id].waiting = r)),
    lib.composition && scenarios.composition(lib).then((r) => (results[lib.id].composition = r)),
  ]),
)
for (const lib of libraries.filter((l) => l.listeners)) {
  // oxlint-disable-next-line no-await-in-loop -- one library at a time on the patched prototype
  results[lib.id].listeners = await scenarios.listenersLeft(lib)
}

const data = {
  libraries,
  sizes,
  results,
  versions,
  // The major version only: the output stays identical across patch releases of the runner's Node.
  node: process.versions.node.split('.')[0],
  entries: sizeEntries,
  entrySource,
  constants: scenarios,
}
const blocks = [
  { path: 'README.md', block: renderReadme(data) },
  { path: 'docs/benchmarks.md', block: renderDetails(data) },
]

for (const { path, block } of blocks) console.log(`<!-- ${path} -->\n${block}\n`)

const files = blocks.map((b) => ({ ...b, text: readFileSync(new URL(b.path, root), 'utf8') }))
if (args.write) {
  for (const f of files) writeFileSync(new URL(f.path, root), replaceBlock(f.text, f.block))
  console.log(`Wrote ${files.map((f) => f.path).join(' and ')}.`)
} else if (args.check) {
  const stale = staleFiles(files)
  if (stale.length > 0) {
    console.error(
      `Stale comparison in ${stale.join(' and ')}: run \`pnpm --filter promisepilot compare --write\`.`,
    )
    process.exitCode = 1
  } else {
    console.log('The comparison in README.md and docs/benchmarks.md is up to date.')
  }
}
