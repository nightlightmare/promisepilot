---
'@promisepilot/migrate': minor
---

The codemod converts `p-limit`: `pLimit(n)` and `pLimit({ concurrency, rejectOnClear })` become
`createLimiter({ concurrency })`, `limit(fn, ...args)` becomes `limit.run(() => fn(...args))` (an
inline function without parameters is passed as is), `activeCount` → `pending`, `pendingCount` →
`size`, `clearQueue()` → `clear()`, `concurrency = n` → `setConcurrency(n)`, `limit.map(items,
mapper)` → `Promise.all(Array.from(items, (item, index) => limit.run(() => mapper(item,
index))))`, `limitFunction(fn, { concurrency })` → `createLimiter({ concurrency }).wrap(fn)` and
`pLimit(n)(fn)` → `createLimiter({ concurrency: n }).run(…)`. A limiter converts completely or not
at all: one use that cannot be rewritten (passed, returned, exported, reassigned) keeps it with a
`limit-kept` TODO on its creation. `--only p-limit` selects the pass.
