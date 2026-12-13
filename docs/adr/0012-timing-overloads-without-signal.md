# 12. Overloads for timing functions that take no signal

- Status: accepted
- Date: 2026-12-14
- Amends: ADR 9 (the "Types" bullet)

## Context

Spec §4 types `debounceAsync`, `throttleAsync` and `latest` as
`fn: (...args: [...A, AbortSignal]) => Promise<T>`. TypeScript infers `A` only when `fn` declares the
signal as its last parameter, so `(q: string) => …` does not compile and a function with no
parameters infers `A = unknown[]` (ADR 9). The v0.3 review asked for overloads that fix both, at the
type level only.

## Decision

Each of the three functions has three overloads, tried in this order:

1. **No parameters:** `fn: F & NoArgs<F>` with `F extends () => Promise<unknown>`, returning a
   function of `[]`. `NoArgs<F>` is `never` unless `Parameters<F>` is exactly `[]`, so functions with
   only optional or rest parameters (which are assignable to `() => …`) skip this overload.
2. **The §4 signature, unchanged:** `fn` declares the signal as its last parameter.
3. **No signal parameter:** `fn: ((...args: A) => Promise<T>) & FixedArgs<A>`, returning a function
   of `A`.

At run time `fn` is still called as `fn(...args, signal)`: a function without a signal parameter
just ignores the extra argument. A function with an optional or rest parameter would receive the
signal in it instead (`(q: string, page?: number)` would get the signal as `page`), so `FixedArgs<A>`
makes overload 3 reject such functions: they must declare the signal parameter (or be wrapped in an
arrow with fixed parameters). `NoArgs` and `FixedArgs` are internal helper types; they appear in the
emitted declarations but are not exported.

## Consequences

`debounceAsync(async (q: string) => …, 300)` and `latest(async () => …)` type-check with exact
argument types. Code written against the §4 signature resolves to overload 2, as before. The
README no longer asks users to add an unused `_signal` parameter.
