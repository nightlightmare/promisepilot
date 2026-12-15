# Stage 4: codemod pass for p-throttle

Add the `p-throttle` pass to `@promisepilot/migrate`: a `pThrottle({ limit, interval })` throttle
becomes one rate-limited `createLimiter` shared by every function it wraps.

Spec: `docs/spec.md` §10 "Stage 4 → Codemod". Decisions: `docs/design/stage-4.md` Q41–Q45, Q48;
ADR 41.

## What to build

- `packages/migrate/src/passes/p-throttle.ts`, registered in the transform and
  `--only p-throttle`.
- Every row of Q48, all-or-nothing per binding:
  - `const throttle = pThrottle({ limit, interval, strict? })` →
    `const throttle = createLimiter({ rate: { limit, interval } })` (`strict` dropped; the
    sliding-window note goes to the summary);
  - `throttle(fn)` → `throttle.wrap(fn)`; inline `pThrottle(opts)(fn)` →
    `createLimiter({ rate: … }).wrap(fn)`;
  - `signal`, `onDelay`, `weight`, or options that are not an object literal → binding untouched,
    with a TODO;
  - `.isEnabled`, `.queueSize`, `.abort` on a throttled function bound with `const` → TODO at the
    use; the throttle binding used any other way → untouched + TODO.

## Acceptance criteria

- [ ] Fixture pairs for every row of Q48 in ESM and CJS, `.js`/`.ts`, including one throttle
      wrapping two functions (one limiter shared), an escaping throttle, `strict: true`.
- [ ] Idempotency over every output; outputs without a TODO type-check against `promisepilot`.
- [ ] Behaviour test: two functions wrapped by one throttle, called in a burst: start times under
      `p-throttle` with `strict: true` and under the rewrite are the same (fake timers / manual
      clock).
- [ ] 100 % coverage of the package stays.
- [ ] Package README: p-throttle section and its TODO messages with manual fixes.
- [ ] `docs/spec.md` §10 Codemod: p-throttle pass marked implemented.
- [ ] Changeset: `@promisepilot/migrate` minor (or folded into the first release).

## Dependencies

Depends on 03.
