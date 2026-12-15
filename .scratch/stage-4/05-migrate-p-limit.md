# Stage 4: codemod pass for p-limit

Add the `p-limit` pass to `@promisepilot/migrate`: `pLimit(n)` limiters become `createLimiter`
limiters with every use rewritten, or stay untouched with a TODO when any use cannot be.

Spec: `docs/spec.md` §10 "Stage 4 → Codemod". Decisions: `docs/design/stage-4.md` Q41–Q45, Q47;
ADR 41.

## What to build

- `packages/migrate/src/passes/p-limit.ts`, registered in the transform and `--only p-limit`.
- Every row of Q47, all-or-nothing per binding (draft 03's use classification):
  - `const limit = pLimit(n)` / `pLimit({ concurrency: n, rejectOnClear })` →
    `createLimiter({ concurrency: n })` (`rejectOnClear` dropped; TODO on `clearQueue` uses when
    it was not `true`);
  - `limit(fn)` with an inline zero-parameter function → `limit.run(fn)`; any other call
    `limit(fn, ...args)` → `limit.run(() => fn(...args))`;
  - `activeCount` → `pending`, `pendingCount` → `size`, `clearQueue()` → `clear()`,
    `concurrency = n` (expression statement) → `setConcurrency(n)`, `concurrency` reads
    unchanged;
  - `limit.map(items, mapper)` with an identifier, member chain or inline function →
    `Promise.all(Array.from(items, (item, index) => limit.run(() => mapper(item, index))))`, with
    parameter names that do not shadow anything `mapper` references;
  - `limitFunction(fn, { concurrency })` → `createLimiter({ concurrency }).wrap(fn)` (TODO on
    `.clearQueue` uses of the result);
  - inline `pLimit(n)(fn)` → `createLimiter({ concurrency: n }).run(…)`;
  - a binding reassigned or used any other way (passed, returned, exported, spread, another
    `map` mapper) → untouched + TODO on its creation.

## Acceptance criteria

- [ ] Fixture pairs for every row of Q47 in ESM and CJS, `.js`/`.ts`/`.tsx`, including a limiter
      that escapes (whole binding kept + TODO), a `let` limiter, nested scopes, `Promise.all`
      over `urls.map((u) => limit(() => fetch(u)))`.
- [ ] Idempotency over every output; outputs without a TODO type-check against `promisepilot`.
- [ ] Behaviour test: `limit.map(items, mapper)` and its rewrite give the same results and the
      same maximum concurrency, sharing the limit with other tasks on the same limiter.
- [ ] 100 % coverage of the package stays.
- [ ] Package README: p-limit section and its TODO messages with manual fixes.
- [ ] `docs/spec.md` §10 Codemod: p-limit pass marked implemented.
- [ ] Changeset: `@promisepilot/migrate` minor (or folded into the first release).

## Dependencies

Depends on 03.
