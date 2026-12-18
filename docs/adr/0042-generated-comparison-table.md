# 42. A generated, CI-checked comparison with p-* and bottleneck

- Status: accepted
- Date: 2026-12-15
- Amends: ADR 14 (benchmarks: adds bottleneck and the comparison)
- Design: `docs/design/stage-4.md` Q62–Q69

## Context

Spec §10 asks for a comparison table with p-* and bottleneck (size, cancellation, leaks,
composition) whose numbers come from scripts in the repository. Throughput numbers
(`docs/benchmarks.md`, ADR 14) depend on the machine. A trial measurement showed that the current
p-* releases mostly remove their abort listeners, which the README's "Why" implies they do not,
and that `size-limit`'s `import: "{ default }"` cannot measure default exports.

## Decision

- **Columns, each a measurement**: size (min+gzip of the typical import, `size-limit` with the
  package's preset on generated entry files); `AbortSignal` support; abort while waiting (an
  abort during a queue, backoff or debounce wait rejects before the blocking work ends and frees
  the place); abort listeners left on one long-lived signal after 10 000 operations (the spec §6.3
  method); composition (retry around a limited call of the same family: one outer abort stops the
  backoff, the queued task and the running attempt). "—" with a footnote where an API has no
  signal.
- **Rows**: retry (`p-retry`), concurrency (`p-limit`, `p-queue`, `bottleneck`), rate limit
  (`p-throttle`, `bottleneck`), debounce (`p-debounce`), memoize (`p-memoize`, once
  `promisepilot/cache` exists), each against promisepilot's function for the job. Bottleneck is
  measured as `bottleneck` and `bottleneck/light`.
- **Generated and checked.** `packages/promisepilot/bench/compare.mjs` (`pnpm --filter
  promisepilot compare`) prints the tables with library and Node versions; `--write` replaces the
  blocks between `<!-- comparison:start -->` and `<!-- comparison:end -->` in `README.md` and
  `docs/benchmarks.md`; `--check` fails when they differ. CI's `check` job runs `--check` after
  the build. Competitors are devDependencies of the core package, pinned by the lockfile.
- **Throughput** stays in `docs/benchmarks.md` only, gains a bottleneck case, and is refreshed by
  hand as before. Amended in implementation: bottleneck needs milliseconds per task (it waits on a
  timer between jobs), so one 100 000-task iteration takes many minutes and tinybench's minimum of
  64 samples would take days. Its case keeps the same task count but runs in its own `Bench` with
  a fixed sample count (`BENCH_SLOW_ITERATIONS`, default 2) and no warmup; `docs/benchmarks.md`
  says so next to the results.
- **Fairness**: only measured cells; footnotes link the scenario code; README prose may not claim
  more than the table shows.

## Consequences

A dependency update that changes a competitor's size fails `compare --check` until the table is
regenerated in that PR, which is the point. CI gets slower by one `size-limit` run over about a
dozen entries. The README's "Why" loses its implied claim that other libraries leak listeners
unless a measurement shows one does.

## Implementation notes (issue #60)

Decisions taken while building `bench/compare/`, within the decision above:

- **Node version as its major only** (`Node 24`). CI's `setup-node` with `node-version: 24` picks
  the latest 24.x, so a full version in the generated blocks would make `--check` fail on every
  Node patch release. promisepilot's own version is not printed either (a version PR would make
  the table stale); its row is "this commit's build".
- **Signal kinds**: "per call", "per instance" (`p-throttle`, `p-debounce`: one signal given when
  the throttled or debounced function is created) and "no". A per-instance signal is the only one
  such a library has, so the behaviour scenarios abort it, and they show what follows from it
  (every pending call rejects; for `p-debounce`, every later call too). "—" (with the library's
  note as a footnote) is used only where the operation takes no signal at all; that includes
  promisepilot's `debounceAsync`, whose callers cancel with `cancel()` and whose `fn` gets a
  signal, but which takes no caller signal.
- **Composition** is a count of three parts (backoff, queued attempt, running attempt) on the
  concurrency rows. The attempt uses the signal the library hands it, or the outer signal by
  closure where it hands none (as `p-retry`'s docs advise); bottleneck's `failed` handler stops
  retrying once that signal aborted. Without the closure, a library with no signal could not
  stop even a running attempt that cooperates.
- **Size**: the rate-limit row uses the `createLimiter` entry (the rate limit is part of it), and
  bottleneck's size cell shows `bottleneck/light` in parentheses. The entries `console.log` the
  import, so promisepilot's numbers are a few bytes above the `size-limit` budgets of the same
  functions, which use `import: "{ … }"`.
- **Listeners left** use operations that succeed (a sequential loop of 10 000 calls; concurrent
  tasks for the limiters; bursts of 100 calls for debounce), so a retry library that only listens
  during a backoff adds none.
- **Timing**: waits of 500 ms, aborts 50 ms in; a result is an order of events (a flag set when
  the wait ends), never a measured duration. The timed scenarios run side by side; the listener
  counts, which patch `AbortSignal.prototype`, run one at a time.
- A change of promisepilot's own size also makes `--check` fail: run `compare --write` in the PR
  that changes it.

## Implementation notes (issue #61, the memoize row)

- **Its own scenarios.** A memoizer has no queue or backoff to wait in, so the memoize row's
  "abort while waiting" is the wait for a shared call: two callers share a call of 500 ms, the
  first one's signal aborts 50 ms in; it passes when that caller rejects at once, the call goes on
  (called once, its signal not aborted) and the other caller gets the value. Its composition is
  `latest(memoizeAsync(fn))` (stage-4 Q64 names only retry around a limiter): of three parts, a
  newer call rejects the older caller at once, a call another caller still waits for goes on, and
  a call nobody waits for any more is cancelled. The count stays out of three like the
  concurrency rows. `docs/benchmarks.md` gets separate tables for both, with their own columns.
- **Listeners left** for memoize: 100 bursts of 100 concurrent calls over 10 new keys (a miss and
  nine joins per key), all on one signal.
- **`p-memoize` reads "no"** in the `AbortSignal` column with a footnote, like `p-limit`, and "—"
  in the other three behaviour columns, its composition cell included (issue #61). A composition
  cell is "—" only where the job has a composition scenario and the library takes no signal;
  jobs without one keep an empty cell. Run through `latest` anyway, `p-memoize` keys the call on
  its first argument and hands `latest`'s signal to the shared call, so the newer call cancels it
  for the other caller: there is no per-caller signal to measure.
