# 10. dedupe semantics the spec leaves open

- Status: accepted
- Date: 2026-12-13

## Context

Spec §4 gives `dedupe(fn, { key?, ttl? })` and §6.1 says concurrent calls are joined and errors
are not cached. The default key, the meaning of `ttl` and its default are open.

## Decision

- **Key**: `opts.key(...args)`, by default `JSON.stringify(args)`. Arguments that JSON cannot tell
  apart (`undefined` and `null`, functions, `Map`s) share a key; such callers should pass `key`. If
  the key cannot be computed (a `bigint`, a cycle), the call rejects instead of throwing.
- **Joining**: while a call with a key is in flight, calls with the same key get its result
  without calling `fn`. `fn` gets no signal (§4), since one caller could not cancel a call others
  share.
- **`ttl`** (ms, default `0`): how long a _successful_ result is reused after it settled. `0` means
  only concurrent calls are joined; `Infinity` keeps results forever (no timer). Any other number
  must be ≥ 0, else `RangeError`. Expiry uses one `clock.setTimeout` per cached result, so the cache
  never holds expired entries.
- **Errors** release the key as soon as the call fails; every caller that joined it gets the error,
  the next call tries again.
- **Extra option `clock`**, as in ADR 1, used only for `ttl`. The options type is exported as
  `DedupeOptions`.

## Consequences

No cache invalidation API in v0.3: a cached result lives for `ttl`. With `ttl: Infinity` and many
distinct keys the cache grows without bound, which the README points out.
