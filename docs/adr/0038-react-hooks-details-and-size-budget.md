# 38. React hooks: details settled in implementation, and how the budget is measured

- Status: accepted
- Date: 2026-12-14
- Amends: ADR 35 (details it left open), ADR 29 (new packages start at `0.0.0`)

## Context

ADR 35 fixes what `useDebouncedAsync` and `useLatestAsync` do. Implementing them left open when
the inner `debounceAsync`/`latest` is created, how an `AbortError` from the latest invocation is
handled, how the `size-limit` budgets can include the core when the core is a peer dependency, and
how the tests run on React 18 when the lockfile pins 19.

## Decision

- **The inner function is created lazily by the first `run`**, from the options of the last
  render, and dropped by the effect cleanup (unmount, StrictMode's simulated unmount, a change of
  `wait` or an option). The effect itself only cancels. So nothing is created or scheduled during
  render or on mount, a `run` from a child's mount effect (which runs before the parent's effects)
  still works, and StrictMode's second mount needs no special case.
- **Only the latest `run` touches the state.** Each `run` takes a number; a settlement is ignored
  unless it belongs to the last number. `cancel()` (and the effect cleanup) takes a new number
  first. This covers superseded, shared (`debounceAsync`'s `superseded: 'share'` resolves earlier
  callers with a newer result) and cancelled invocations alike, without relying on the core's
  rejection reasons.
- **An `AbortError` from the latest invocation is treated as a cancel**: `status` returns to the
  last settled one and `error` is untouched. This happens when `fn` aborts on its own (another
  signal, a `trailing: false` burst with nothing to share). Errors are recognised by
  `name === 'AbortError'`, so `DOMException`s from `fetch` count too.
- **`fn` and the options are kept in the hook's state object and updated during render.** The
  spec asks for `fn` "read from a ref at invocation"; assigning during render keeps a `run` from
  a child's effect on the newest `fn` (a layout or passive effect would update it after the
  children's effects) and adds no effect to the bundle. A render React discards can leave a newer
  `fn` behind; the next commit renders it anyway.
- **`flush()`'s promise is caught internally**; the outcome reaches the state through `run`'s
  own promise. Before the first `run` there is nothing to flush.
- **Budgets measure the core, `react` external.** `size-limit` makes every peer dependency
  external, so the budgets live in `packages/react/.size-limit.js` with `modifyRolldownConfig`
  setting `external` to `react` only. Measured: `useDebouncedAsync` 1.11 kB (≤ 1.3 kB),
  `useLatestAsync` 0.84 kB (≤ 1.0 kB), whole package 1.2 kB (≤ 1.5 kB), min+gzip.
- **Tests on React 18 and 19.** The lockfile pins React 19 (and `@types/react` 19); the CI job
  `test-react` re-installs React 18 and its types in the package before running typecheck and
  tests on the 18 leg. Tests and typecheck resolve `promisepilot` to the core's sources (Vitest
  alias, `tsconfig` paths), so they need no build first.
- **Publish checks.** `check:publish` packs the package and checks that the packed manifest has
  no `workspace:` range, that `README.md` and `LICENSE` are in it, and that both builds start
  with the `'use client'` directive (a `banner`, since bundlers drop module-level directives from
  sources), then runs `publint` and `attw`.
- **Version.** The package starts at `0.0.0` with a `minor` changeset, so its first version PR
  makes it `0.1.0`; `scripts/release.mjs` skips packages at `0.0.0` until then (ADR 29).

## Consequences

The hooks add about 0.3 kB to the core functions they wrap. The 18 leg of `test-react` does not
use the lockfile for React; a React 18 regression in a dependency of the tests shows up there
first.
