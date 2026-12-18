# Benchmarks

Spec §6.5: limiter throughput against `p-limit`, `p-queue` and `bottleneck` on 100 000
micro-tasks, and the
overhead of `retry` without errors against a direct call. Goal: no more overhead than `p-queue`.

Run them with `pnpm --filter promisepilot bench` (builds `dist`, then runs
`packages/promisepilot/bench/run.mjs` with
[tinybench](https://github.com/tinylibs/tinybench); `BENCH_TIME=<ms>` sets the time per case).
Every library used here is a devDependency. Numbers depend on the machine; compare libraries within
one run, not across runs.

- **Limiter:** each iteration creates a limiter and pushes 100 000 tasks `async () => 1` through it,
  then awaits all of them. Lower is better. `bottleneck` runs as
  `new Bottleneck({ maxConcurrent })` with `limiter.schedule(fn)`.
- **bottleneck's sample count:** one bottleneck iteration takes minutes, far longer than the default
  `BENCH_TIME` of 2 s, and tinybench's minimum of 64 samples would take days. Rather than give it
  fewer tasks, its case keeps the 100 000 tasks and runs in its own bench with a fixed number of
  samples and no warmup: `BENCH_SLOW_ITERATIONS=<n>` (default 2). With two samples its "±" is
  wide; a full run takes about half an hour.
- **Retry:** each iteration makes 10 000 sequential calls of `async () => 1`, directly, through
  `retry(fn)` and through `pRetry(fn)`, all with default options. Lower is better.

## Results (stage 4, with bottleneck)

Node v24.23.0, linux/x64, p-limit 7.3.3, p-queue 10.0.0, bottleneck 2.19.5, p-retry 9.0.0,
tinybench 6.2.5. One `pnpm --filter promisepilot bench` run on a shared machine that was busy with
other jobs (load average 4–7 on 16 cores), so every row is slower and noisier than in the v0.4
run below; compare rows within this run only. A first run under heavier load (average 10–14) was
discarded.

### 100k micro-tasks, concurrency 1

| Library                    | ms / iteration |      ± | Samples |
| -------------------------- | -------------: | -----: | ------: |
| promisepilot createLimiter |          524.2 | 28.5 % |      64 |
| p-limit                    |          532.7 | 40.4 % |      64 |
| p-queue                    |         2324.3 | 48.5 % |      64 |
| bottleneck                 |       408441.4 | 97.3 % |       2 |

### 100k micro-tasks, concurrency 16

| Library                    | ms / iteration |      ± | Samples |
| -------------------------- | -------------: | -----: | ------: |
| promisepilot createLimiter |          245.1 |  9.0 % |      64 |
| p-limit                    |          341.2 | 25.9 % |      64 |
| p-queue                    |          568.9 |  6.1 % |      64 |
| bottleneck                 |       301266.9 | 48.0 % |       2 |

### 10k successful calls, one at a time

| Library            | ms / iteration |     ± | Samples |
| ------------------ | -------------: | ----: | ------: |
| direct call        |            1.0 | 1.0 % |    2019 |
| promisepilot retry |            5.8 | 2.1 % |     343 |
| p-retry            |            6.0 | 2.6 % |     336 |

### Reading

- **bottleneck** takes about 4.1 ms per task at concurrency 1 and 3.0 ms at concurrency 16
  (408 s and 301 s per 100 000 tasks), roughly 800× and 1 200× the limiter's time in the same run.
  Its local datastore yields with `setTimeout(0)` on every call and each job is started from its
  own `setTimeout`, so a task costs milliseconds rather than microseconds; per-task time also grows
  with the queue length (a manual check on the same machine took about 8 s for 1 000 tasks and
  185 s for 20 000 at concurrency 1). For queues of thousands of cheap tasks that overhead
  dominates; for a few slow requests per second, the job bottleneck is usually chosen for, it
  hardly matters.
- The order of the other rows matches the v0.4 run: the limiter is as fast as `p-limit` or faster
  and 2–4× faster than `p-queue`, and `retry` adds about 0.5 µs to a successful call, the same
  as `p-retry`.

## Results (v0.4)

Node v24.23.0, linux/x64, p-limit 7.3.3, p-queue 10.0.0, p-retry 9.0.0. Kept as history.

### 100k micro-tasks, concurrency 1

| Library                    | ms / iteration |     ± | Samples |
| -------------------------- | -------------: | ----: | ------: |
| promisepilot createLimiter |          156.3 | 4.4 % |      64 |
| p-limit                    |          203.6 | 7.3 % |      64 |
| p-queue                    |          458.7 | 2.8 % |      64 |

### 100k micro-tasks, concurrency 16

| Library                    | ms / iteration |     ± | Samples |
| -------------------------- | -------------: | ----: | ------: |
| promisepilot createLimiter |          179.5 | 5.4 % |      64 |
| p-limit                    |          181.3 | 5.4 % |      64 |
| p-queue                    |          467.7 | 3.4 % |      64 |

### 10k successful calls, one at a time

| Library            | ms / iteration |     ± | Samples |
| ------------------ | -------------: | ----: | ------: |
| direct call        |            1.1 | 1.6 % |    1777 |
| promisepilot retry |            8.2 | 3.4 % |     244 |
| p-retry            |            6.9 | 2.9 % |     291 |

### Reading (v0.4)

- The limiter handles a task in about 1.6–1.8 µs, as fast as `p-limit` and about 2.5× faster than
  `p-queue`, while also supporting priorities, rate limits and per-task signals.
- `retry` adds about 0.7 µs to a successful call (8.2 − 1.1 ms per 10 000 calls), close to
  `p-retry` (0.6 µs) and well under `p-queue`'s ~4.6 µs per task. Before v0.4 it added about
  3.3 µs: it built two guards (abort controllers and listeners) even when nothing could abort them.
  Passing `signal`, `totalTimeout` or `attemptTimeout` brings those guards back, by design.

## Comparison

Spec §6.5, [ADR 42](./adr/0042-generated-comparison-table.md): promisepilot against `p-retry`,
`p-limit`, `p-queue`, `p-throttle`, `p-debounce`, `p-memoize` and `bottleneck` on size, cancellation, listener
leaks and composition. Unlike the throughput numbers above, every column is deterministic for a
lockfile, so the tables below and the summary in the README are generated and checked:
`pnpm --filter promisepilot compare` (builds `dist`, then runs
`packages/promisepilot/bench/compare.mjs`) prints them, `--write` replaces the blocks between the
`comparison` markers here and in `README.md`, and `--check` (run by CI) fails when either is
stale. Competitors are devDependencies of `packages/promisepilot`, used only through their
documented API at the installed version; a cell where a library takes no signal for the operation
reads "—" instead of a result.

<!-- comparison:start -->
<!-- Generated by `pnpm --filter promisepilot compare --write` (packages/promisepilot/bench/compare/); do not edit by hand. -->

Node 24; `bottleneck` 2.19.5, `p-debounce` 6.0.0, `p-limit` 7.3.3, `p-memoize` 9.0.0, `p-queue` 10.0.0, `p-retry` 9.0.0, `p-throttle` 8.1.1; promisepilot from this commit's build.

### Size

[`size.mjs`](../packages/promisepilot/bench/compare/size.mjs) writes one entry file per import into a temporary directory and measures them with `size-limit --json`, the package's preset and `gzip: true`, like the package's own budgets. promisepilot is imported from the built `dist`; the rate limit is part of `createLimiter`, so both limiter rows share one entry. `bottleneck` is measured as its default entry and as `bottleneck/light` (no Redis clustering).

| Entry                                                                         | min+gzip |
| ----------------------------------------------------------------------------- | -------: |
| `import { retry } from 'dist/retry.js'; console.log(retry)`                   |  1.21 kB |
| `import { createLimiter } from 'dist/limiter.js'; console.log(createLimiter)` |  1.25 kB |
| `import { debounceAsync } from 'dist/timing.js'; console.log(debounceAsync)`  |  0.78 kB |
| `import { memoizeAsync } from 'dist/cache.js'; console.log(memoizeAsync)`     |  0.96 kB |
| `import x from 'p-retry'; console.log(x)`                                     |  1.76 kB |
| `import x from 'p-limit'; console.log(x)`                                     |  0.80 kB |
| `import x from 'p-queue'; console.log(x)`                                     |  3.40 kB |
| `import x from 'p-throttle'; console.log(x)`                                  |  1.42 kB |
| `import x from 'p-debounce'; console.log(x)`                                  |  0.59 kB |
| `import x from 'p-memoize'; console.log(x)`                                   |  0.85 kB |
| `import x from 'bottleneck'; console.log(x)`                                  | 14.61 kB |
| `import x from 'bottleneck/light'; console.log(x)`                            |  6.95 kB |

### `AbortSignal`

From each library's descriptor in [`libraries.mjs`](../packages/promisepilot/bench/compare/libraries.mjs): where the documented API takes a signal for the operation.

| Job         | Library                               | Operation                                | Signal        |
| ----------- | ------------------------------------- | ---------------------------------------- | ------------- |
| Retry       | promisepilot `retry`                  | `retry(fn, { signal })`                  | per call      |
| Retry       | `p-retry`                             | `pRetry(fn, { signal })`                 | per call      |
| Concurrency | promisepilot `createLimiter`          | `limiter.run(fn, { signal })`            | per call      |
| Concurrency | `p-limit`                             | `limit(fn)`                              | no¹           |
| Concurrency | `p-queue`                             | `queue.add(fn, { signal })`              | per call      |
| Concurrency | `bottleneck`                          | `limiter.schedule(fn)`                   | no²           |
| Rate limit  | promisepilot `createLimiter` (`rate`) | `limiter.run(fn, { signal })`            | per call      |
| Rate limit  | `p-throttle`                          | `pThrottle({ limit, interval, signal })` | per instance³ |
| Rate limit  | `bottleneck`                          | `limiter.schedule(fn)`                   | no²           |
| Debounce    | promisepilot `debounceAsync`          | `debounced(...args)`                     | no⁴           |
| Debounce    | `p-debounce`                          | `pDebounce(fn, wait, { signal })`        | per instance⁵ |
| Memoize     | promisepilot `memoizeAsync`           | `memoized(...args, signal)`              | per call      |
| Memoize     | `p-memoize`                           | `memoized(...args)`                      | no⁶           |

### Abort while waiting

[`scenarios.mjs`](../packages/promisepilot/bench/compare/scenarios.mjs) (`abortWhileWaiting`), real timers: a call waits 500 ms and is aborted 50 ms in. Queue: concurrency 1 behind a task running 500 ms. Rate limit: one start per 500 ms, behind the start that used it. Retry: one retry after a 500 ms backoff, the first attempt failing. Debounce: a 500 ms wait. It passes when the aborted call rejects before the wait ends, its task never runs (for retry: no second attempt), and the next task still runs (for queue and rate limit, a task queued behind the aborted one; for retry and debounce, a call made after the abort). A per-instance signal is the only one such a library has, so the scenario aborts it. Not measured (no signal): `p-limit`¹, `bottleneck`², promisepilot `debounceAsync`⁴, `p-memoize`⁶.

| Job         | Library                               | Rejects before the wait ends | Aborted task skipped | Next task runs | Result |
| ----------- | ------------------------------------- | :--------------------------: | :------------------: | :------------: | :----: |
| Retry       | promisepilot `retry`                  |              ✓               |          ✓           |       ✓        |   ✓    |
| Retry       | `p-retry`                             |              ✓               |          ✓           |       ✓        |   ✓    |
| Concurrency | promisepilot `createLimiter`          |              ✓               |          ✓           |       ✓        |   ✓    |
| Concurrency | `p-queue`                             |              ✓               |          ✓           |       ✓        |   ✓    |
| Rate limit  | promisepilot `createLimiter` (`rate`) |              ✓               |          ✓           |       ✓        |   ✓    |
| Rate limit  | `p-throttle`                          |              ✓               |          ✓           |       ✗        |   ✗    |
| Debounce    | `p-debounce`                          |              ✓               |          ✓           |       ✗        |   ✗    |

Memoize: two callers share one call of a function that takes 500 ms, and the first caller's signal aborts 50 ms in. It passes when that caller rejects before the call ends, the call goes on (called once, its signal not aborted), and the other caller gets its value.

| Job     | Library                     | Aborted caller rejects at once | Shared call goes on | Other caller gets the value | Result |
| ------- | --------------------------- | :----------------------------: | :-----------------: | :-------------------------: | :----: |
| Memoize | promisepilot `memoizeAsync` |               ✓                |          ✓          |              ✓              |   ✓    |

### Listeners left

[`scenarios.mjs`](../packages/promisepilot/bench/compare/scenarios.mjs) (`listenersLeft`), the spec §6.3 method: `AbortSignal.prototype.addEventListener` and `removeEventListener` are wrapped to count `abort` listeners on one long-lived signal while 10 000 operations that all succeed use it; the table shows the counts once they settled. Retry: sequential calls. Concurrency: concurrent tasks at concurrency 4. Rate limit: concurrent calls, 1000 starts per 10 ms. Debounce: bursts of 100 calls with a 1 ms wait. Memoize: bursts of 100 concurrent calls over 10 new keys (each key one call, joined by nine callers). Not measured (no signal): `p-limit`¹, `bottleneck`², promisepilot `debounceAsync`⁴, `p-memoize`⁶.

| Job         | Library                               | `abort` added | Removed | Left |
| ----------- | ------------------------------------- | ------------: | ------: | ---: |
| Retry       | promisepilot `retry`                  |         10000 |   10000 |    0 |
| Retry       | `p-retry`                             |             0 |       0 |    0 |
| Concurrency | promisepilot `createLimiter`          |             1 |       1 |    0 |
| Concurrency | `p-queue`                             |             2 |       2 |    0 |
| Rate limit  | promisepilot `createLimiter` (`rate`) |             1 |       1 |    0 |
| Rate limit  | `p-throttle`                          |             1 |       0 |    1 |
| Debounce    | `p-debounce`                          |           100 |     100 |    0 |
| Memoize     | promisepilot `memoizeAsync`           |         10000 |   10000 |    0 |

### Composition

[`scenarios.mjs`](../packages/promisepilot/bench/compare/scenarios.mjs) (`composition`): retry (one retry, 500 ms backoff) around a call of a concurrency-1 limiter of the same family, aborted through one outer signal 50 ms in. Backoff: the first attempt fails at once; passes when the call rejects before the backoff ends and no second attempt runs. Queued attempt: the limiter is busy for 500 ms; passes when the call rejects before then and the attempt never runs. Running attempt: the attempt takes 500 ms and stops when its signal aborts; passes when its signal aborted and the call rejects before 500 ms. The attempt gets the signal the library hands it, or the outer signal (by closure) where the library hands it none; bottleneck's `failed` handler retries unless that signal aborted.

| Family                                 | Backoff | Queued attempt | Running attempt | Stopped |
| -------------------------------------- | :-----: | :------------: | :-------------: | :-----: |
| promisepilot `retry` + `createLimiter` |    ✓    |       ✓        |        ✓        |   3/3   |
| `p-retry` + `p-limit`                  |    ✓    |       ✗        |        ✓        |   2/3   |
| `p-retry` + `p-queue`                  |    ✓    |       ✓        |        ✓        |   3/3   |
| `bottleneck` (`failed`-event retry)    |    ✗    |       ✗        |        ✓        |   1/3   |

Memoize: `latest` (from `promisepilot/timing`) around the memoized function, which hands each call a signal of its own as the last argument. Older caller: a newer call rejects the older caller before its call ends. Shared call: another caller waits for the older caller's key with no signal; passes when that call is not cancelled and the other caller gets its value. Unshared call: the older caller was the only one waiting for its key; passes when that call's signal aborts. Not measured (no signal): `p-memoize`⁶.

| Function                                | Older caller rejects | Shared call goes on | Unshared call cancelled | Stopped |
| --------------------------------------- | :------------------: | :-----------------: | :---------------------: | :-----: |
| promisepilot `latest(memoizeAsync(fn))` |          ✓           |          ✓          |            ✓            |   3/3   |

### Notes

¹ `p-limit` takes no signal; `limit.clearQueue()` drops every queued task.

² `bottleneck` takes no signal; `limiter.stop()` drops every waiting job of the limiter, and a job `expiration` fails a job that runs too long.

³ `p-throttle` takes one signal per throttle: aborting it rejects every pending call of every function it throttles. It adds one `abort` listener per signal and removes it when the signal aborts or the throttled functions are garbage-collected.

⁴ `debounceAsync` takes no caller signal: `debounced.cancel()` rejects every waiting caller, and `fn` gets a signal that aborts when its invocation is superseded or cancelled.

⁵ `p-debounce` takes one signal per debounced function: aborting it rejects every waiting call, and every later call rejects at once.

⁶ `p-memoize` takes no signal: a caller cannot leave a shared call, and the call is never cancelled; `pMemoizeClear(memoized)` empties the cache.
<!-- comparison:end -->
