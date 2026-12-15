# Stage 4: codemod pass for p-retry

Add the `p-retry` pass to `@promisepilot/migrate`: `pRetry` → `retry`, `makeRetriable` →
`retryable`, option renames with the old defaults written out, the attempt number, `AbortError` →
`StopRetry`, and TODOs where the mapping is not exact.

Spec: `docs/spec.md` §10 "Stage 4 → Codemod". Decisions: `docs/design/stage-4.md` Q41–Q46, Q50;
ADR 41.

## What to build

- `packages/migrate/src/passes/p-retry.ts`, registered in the transform and `--only p-retry`.
- Every row of Q46, using draft 03's helpers (bindings, references, imports, TODOs):
  - `pRetry(input, opts)` → `retry(…)`; `makeRetriable(fn, opts)` → `retryable(…)`;
  - `input`: unchanged with no parameter; one parameter `n` → `{ attempt: n }`; any other
    expression `f` → `({ attempt }) => f(attempt)`;
  - options: same names kept; `minTimeout`/`maxTimeout` renamed; missing `retries`,
    `minTimeout`, `maxTimeout`, `randomize` written out as `retries: 10`, `minDelay: 1000`,
    `maxDelay: Infinity`, `jitter: 'none'`; `randomize` literal → `jitter`; `maxRetryTime` →
    `totalTimeout` + TODO; `shouldRetry` with a destructured `{ error, attemptNumber,
    retriesLeft }` (only those keys) → `(error, { attempt: attemptNumber, retriesLeft })`;
    other `shouldRetry`, `onFailedAttempt`, `shouldConsumeRetry`, `unref` kept + TODO;
    non-literal or spread options passed through + TODO;
  - `new AbortError(x)` → `new StopRetry(x)` for a string/template `x`, else
    `new StopRetry(undefined, { cause: x })`, + TODO; `instanceof AbortError` → `instanceof
    StopRetry`; p-retry's `AbortError` never collides with promisepilot's (which is not imported);
  - summary notes: `RetryError` on exhaustion, non-network `TypeError`s are retried,
    `Retry-After` is honoured.
- Confirm in a test that `retry` accepts `maxDelay: Infinity` and that its delays then match
  p-retry's for 10 retries; if not, emit the largest accepted value instead and record it in the
  package README.

## Acceptance criteria

- [ ] Fixture pairs for every row of Q46, ESM and CJS (`const pRetry = require('p-retry')`,
      destructured `{ AbortError }`), `.js`/`.ts`, aliases, shadowing, `makeRetriable` on a
      method reference, an existing promisepilot import, a local named `retry` (aliasing).
- [ ] Idempotency over every output; outputs without a TODO type-check against `promisepilot`.
- [ ] Behaviour test: for a function failing k times then succeeding (k = 0, 3, 11), `pRetry`
      with default options and the rewritten `retry` call make the same number of attempts with
      the same delays (fake timers / manual clock) and settle the same way, except the documented
      `RetryError` wrapping on exhaustion.
- [ ] 100 % coverage of the package stays.
- [ ] Package README: p-retry section and its TODO messages with manual fixes.
- [ ] `docs/spec.md` §10 Codemod: p-retry pass marked implemented.
- [ ] Changeset: `@promisepilot/migrate` minor (or folded into the first release if 03 is not
      released yet).

## Dependencies

Depends on 03.
