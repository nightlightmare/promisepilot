---
'@promisepilot/migrate': minor
---

First release of `@promisepilot/migrate`: `npx @promisepilot/migrate [paths…]` (bin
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
