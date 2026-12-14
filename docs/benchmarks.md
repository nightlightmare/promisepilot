# Benchmarks

Spec §6.5: limiter throughput against `p-limit` and `p-queue` on 100 000 micro-tasks, and the
overhead of `retry` without errors against a direct call. Goal: no more overhead than `p-queue`.

Run them with `pnpm --filter promisepilot bench` (builds `dist`, then runs
`packages/promisepilot/bench/run.mjs` with
[tinybench](https://github.com/tinylibs/tinybench); `BENCH_TIME=<ms>` sets the time per case).
Every library used here is a devDependency. Numbers depend on the machine; compare libraries within
one run, not across runs.

- **Limiter:** each iteration creates a limiter and pushes 100 000 tasks `async () => 1` through it,
  then awaits all of them. Lower is better.
- **Retry:** each iteration makes 10 000 sequential calls of `async () => 1`, directly, through
  `retry(fn)` and through `pRetry(fn)`, all with default options. Lower is better.

## Results (v0.4)

Node v24.23.0, linux/x64, p-limit 7.3.3, p-queue 10.0.0, p-retry 9.0.0.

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

## Reading

- The limiter handles a task in about 1.6–1.8 µs, as fast as `p-limit` and about 2.5× faster than
  `p-queue`, while also supporting priorities, rate limits and per-task signals.
- `retry` adds about 0.7 µs to a successful call (8.2 − 1.1 ms per 10 000 calls), close to
  `p-retry` (0.6 µs) and well under `p-queue`'s ~4.6 µs per task. Before v0.4 it added about
  3.3 µs: it built two guards (abort controllers and listeners) even when nothing could abort them.
  Passing `signal`, `totalTimeout` or `attemptTimeout` brings those guards back, by design.
