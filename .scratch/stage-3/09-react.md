# Stage 3: @promisepilot/react (useDebouncedAsync, useLatestAsync)

Stage 3 (`docs/spec.md` §8 and §10 "React hooks", `docs/design/stage-3.md` Q64–Q69, ADR 35).

## What to build

- New package `packages/react` (`@promisepilot/react`, `0.1.0`): ESM + CJS with types, a
  `'use client'` banner on both builds, `sideEffects: false`, `engines.node >= 20`,
  `publishConfig: { access: "public", provenance: true }`, peers `react: ">=18"` and
  `promisepilot: ">=0.1.0 <1"`, no runtime dependencies; own README, CHANGELOG, LICENSE copy,
  `size-limit`.
- `useDebouncedAsync(fn, wait, { leading, trailing, maxWait })` on `debounceAsync`, returning
  `{ status, data, error, run, cancel, flush }`; `useLatestAsync(fn)` on `latest`, returning
  `{ status, data, error, run, cancel }`. Both with the three overloads of ADR 12 (no
  parameters, signal last, fixed parameters without a signal).
- State rules of ADR 35: `pending` on `run` (also while debouncing), success/failure updates,
  superseded/cancelled/unmounted invocations and `AbortError` never touch state, `cancel()`
  returns to the last settled status.
- `run`/`cancel`/`flush` stable; `fn` read from a ref; changing `wait` or an option cancels and
  recreates; unmount cancels; StrictMode remount recreates; nothing runs during render.

## Acceptance criteria

- [ ] Tests with Testing Library and happy-dom on the manual clock (passed through options for
      tests only via the core's `clock` option, or `vi` timers if the hooks do not expose
      `clock`): debounce bursts, leading/trailing/maxWait, `flush`, supersede in `useLatestAsync`,
      stale results never rendered, errors kept with last data, `cancel`, option changes,
      unmount aborts the running invocation's signal, StrictMode double mount, no
      unhandled rejections, stable identities across renders.
- [ ] Server render (`react-dom/server` `renderToString`) returns `idle` state and starts nothing.
- [ ] CI job runs the tests on React 18 and React 19.
- [ ] `expectTypeOf` for the overloads and `run`'s parameter types.
- [ ] 100% coverage.
- [ ] `size-limit` with `react` external: `useDebouncedAsync` ≤ 1.3 kB including
      `debounceAsync`, `useLatestAsync` ≤ 1.0 kB including `latest`, whole ≤ 1.5 kB.
- [ ] publint/attw on the packed tarball; no `workspace:` in the packed manifest; the
      `'use client'` directive is the first statement of both builds.
- [ ] README (search-box example, state rules, why `run` returns nothing, when to use the core
      directly); the core README links to it; changeset for `@promisepilot/react` (minor → 0.1.0).
- [ ] First publish. Needs: maintainer — slice 03 steps for `@promisepilot/react` after merge.

## Dependencies

Depends on 02. Publishing depends on 03. Independent of 04–08.
