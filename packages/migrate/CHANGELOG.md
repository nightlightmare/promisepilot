# @promisepilot/migrate

## 0.1.0

### Minor Changes

- 33fb756: First release of `@promisepilot/migrate`: `npx @promisepilot/migrate [paths…]` (bin
  `promisepilot-migrate`) rewrites `p-retry` and `p-debounce` code to promisepilot on jscodeshift's
  runner. `pRetry(input, options)` becomes `retry(…)` and `makeRetriable(fn, options)` becomes
  `retryable(…)`, with renamed options (`minTimeout` → `minDelay`, `maxTimeout` → `maxDelay`,
  `randomize` → `jitter`), p-retry's defaults written out (`retries: 10, minDelay: 1000, maxDelay:
  Infinity, jitter: 'none'`), the attempt number as `{ attempt }`, destructured `shouldRetry`
  callbacks rewritten, and `AbortError` → `StopRetry`. `pDebounce(fn, wait)` becomes
  `debounceAsync(fn, wait)` (`before: true` → `leading: true, trailing: false`) and
  `pDebounce.promise(fn)` becomes `dedupe(fn, { key: () => '' })`. Anything that would not behave
  the same stays as it was with a `// TODO(promisepilot-migrate): …` comment (idempotent). ESM and
  CommonJS, scope-aware references, merged and aliased `promisepilot` imports, parser per file
  (`ts`, `tsx`, `babel`). Flags `--dry`, `--print`, `--only`, `--parser`, `--extensions`,
  `--ignore-pattern`, `--run-in-band`, `--force`, `--silent`; refuses to write on a dirty git tree;
  prints a summary with every TODO's `file:line`; exits `1` only when a file fails. `./transform`
  is exported (CommonJS) for the jscodeshift CLI. Node ≥ 20.
- ee76ff9: The codemod converts `p-limit`: `pLimit(n)` and `pLimit({ concurrency, rejectOnClear })` become
  `createLimiter({ concurrency })`, `limit(fn, ...args)` becomes `limit.run(() => fn(...args))` (an
  inline function without parameters is passed as is), `activeCount` → `pending`, `pendingCount` →
  `size`, `clearQueue()` → `clear()`, `concurrency = n` → `setConcurrency(n)`, `limit.map(items,
  mapper)` → `Promise.all(Array.from(items, (item, index) => limit.run(() => mapper(item,
  index))))`, `limitFunction(fn, { concurrency })` → `createLimiter({ concurrency }).wrap(fn)` and
  `pLimit(n)(fn)` → `createLimiter({ concurrency: n }).run(…)`. A limiter converts completely or not
  at all: one use that cannot be rewritten (passed, returned, exported, reassigned) keeps it with a
  `limit-kept` TODO on its creation. `--only p-limit` selects the pass.
- 457ba3b: `p-throttle` pass (`--only p-throttle`): `const throttle = pThrottle({ limit, interval })` becomes
  `createLimiter({ rate: { limit, interval } })` and every `throttle(fn)` becomes
  `throttle.wrap(fn)`, so the functions one throttle wrapped still share one budget; inline
  `pThrottle(opts)(fn)` becomes `createLimiter({ rate: … }).wrap(fn)`. `strict` is dropped (the
  window always slides; the summary explains the difference). A throttle with `signal`, `onDelay`,
  `weight`, options that are not a literal, a literal `limit`/`interval` `createLimiter` rejects, or
  used other than as `throttle(fn)` stays as it was with a TODO; `.isEnabled`, `.queueSize` and
  `.abort` on a throttled function get a TODO at the use.
