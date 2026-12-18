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
// bottleneck spends milliseconds per task (it waits on a timer between jobs), so one iteration of
// 100 000 tasks takes many minutes and tinybench's minimum of 64 samples would take days. It keeps
// the same task count but runs in its own bench with a fixed number of samples and no warmup
// (BENCH_SLOW_ITERATIONS, default 2): see docs/benchmarks.md.
const slow = {
  iterations: Number(process.env.BENCH_SLOW_ITERATIONS ?? 2),
  time: 0,
  warmup: false,
}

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

// A suite is a name and the benches whose tasks form its table.
const suites = []
for (const concurrency of [1, 16]) {
  const name = `100k micro-tasks, concurrency ${concurrency}`
  suites.push({
    name,
    benches: [
      new Bench({ name, time })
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
        }),
      new Bench({ name, ...slow }).add('bottleneck', async () => {
        const limiter = new Bottleneck({ maxConcurrent: concurrency })
        await drain((fn) => limiter.schedule(fn))
      }),
    ],
  })
}
{
  const name = '10k successful calls, one at a time'
  suites.push({
    name,
    benches: [
      new Bench({ name, time })
        .add('direct call', () => repeat(task))
        .add('promisepilot retry', () => repeat(() => retry(task)))
        .add('p-retry', () => repeat(() => pRetry(task))),
    ],
  })
}

const version = (name) =>
  JSON.parse(readFileSync(new URL(`../node_modules/${name}/package.json`, import.meta.url), 'utf8'))
    .version
const libraries = ['p-limit', 'p-queue', 'bottleneck', 'p-retry', 'tinybench']
console.log(
  `Node ${process.version}, ${process.platform}/${process.arch}, ` +
    `${libraries.map((name) => `${name} ${version(name)}`).join(', ')}\n`,
)
for (const suite of suites) {
  const tasks = []
  for (const bench of suite.benches) {
    // oxlint-disable-next-line no-await-in-loop -- benches run one after another
    await bench.run()
    tasks.push(...bench.tasks)
  }
  console.log(`## ${suite.name}\n`)
  console.log('| Library | ms / iteration | ± | Samples |')
  console.log('| --- | ---: | ---: | ---: |')
  for (const t of tasks) {
    const { latency } = t.result
    console.log(
      `| ${t.name} | ${latency.mean.toFixed(1)} | ${latency.rme.toFixed(1)} % | ${latency.samplesCount} |`,
    )
  }
  console.log()
}
