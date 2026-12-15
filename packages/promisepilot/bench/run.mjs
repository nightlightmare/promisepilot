// Benchmarks from spec §6.5, run against the built `dist`: `pnpm bench`.
// - limiter throughput vs p-limit, p-queue and bottleneck on 100 000 micro-tasks;
// - retry overhead without errors vs a direct call (and p-retry).
// Every dependency here is a devDependency; nothing is shipped.
import { readFileSync } from 'node:fs'
import Bottleneck from 'bottleneck'
import pLimit from 'p-limit'
import PQueue from 'p-queue'
import pRetry from 'p-retry'
import { Bench } from 'tinybench'
import { createLimiter, retry } from '../dist/index.js'

const TASKS = 100_000
const CALLS = 10_000
const time = Number(process.env.BENCH_TIME ?? 2_000)

const task = async () => 1
const drain = (run) => {
  const runs = []
  for (let i = 0; i < TASKS; i++) runs.push(run(task))
  return Promise.all(runs)
}
const repeat = async (call) => {
  for (let i = 0; i < CALLS; i++) {
    // oxlint-disable-next-line no-await-in-loop -- sequential calls measure per-call overhead
    await call()
  }
}

const suites = []
for (const concurrency of [1, 16]) {
  suites.push(
    new Bench({ name: `100k micro-tasks, concurrency ${concurrency}`, time })
      .add('promisepilot createLimiter', async () => {
        const limiter = createLimiter({ concurrency })
        await drain((fn) => limiter.run(fn))
      })
      .add('p-limit', async () => {
        const limit = pLimit(concurrency)
        await drain((fn) => limit(fn))
      })
      .add('p-queue', async () => {
        const queue = new PQueue({ concurrency })
        await drain((fn) => queue.add(fn))
      })
      .add('bottleneck', async () => {
        const limiter = new Bottleneck({ maxConcurrent: concurrency })
        await drain((fn) => limiter.schedule(fn))
      }),
  )
}
suites.push(
  new Bench({ name: '10k successful calls, one at a time', time })
    .add('direct call', () => repeat(task))
    .add('promisepilot retry', () => repeat(() => retry(task)))
    .add('p-retry', () => repeat(() => pRetry(task))),
)

const version = (name) =>
  JSON.parse(readFileSync(new URL(`../node_modules/${name}/package.json`, import.meta.url), 'utf8'))
    .version
const libraries = ['p-limit', 'p-queue', 'bottleneck', 'p-retry', 'tinybench']
console.log(
  `Node ${process.version}, ${process.platform}/${process.arch}, ` +
    `${libraries.map((name) => `${name} ${version(name)}`).join(', ')}\n`,
)
for (const suite of suites) {
  // oxlint-disable-next-line no-await-in-loop -- suites run one after another
  await suite.run()
  console.log(`## ${suite.name}\n`)
  console.log('| Library | ms / iteration | ± | Samples |')
  console.log('| --- | ---: | ---: | ---: |')
  for (const t of suite.tasks) {
    const { latency } = t.result
    console.log(
      `| ${t.name} | ${latency.mean.toFixed(1)} | ${latency.rme.toFixed(1)} % | ${latency.samplesCount} |`,
    )
  }
  console.log()
}
