# 1. Injectable `clock` and `random` as extra options

- Status: accepted
- Date: 2026-12-12

## Context

Spec §3 promises deterministic testing through injected time and randomness (`clock`, `random`),
but the v0.1 signatures in §4 (`sleep`, `withTimeout`, `RetryOptions`) do not list them.
`LimiterOptions` in §4 already has `clock?: Clock`.

## Decision

- `sleep` and `withTimeout` accept an optional `clock` in their `opts`.
- `RetryOptions` gets two optional fields: `clock?: Clock` and `random?: () => number`
  (values in `[0, 1)`, default `Math.random`).
- `Clock` (`now`, `setTimeout`, `clearTimeout`) and `defaultClock` are exported from the root.

## Consequences

The §4 signatures are a strict subset of the shipped ones, so code written against the spec works
unchanged. Tests (ours and users') drive time without global fake timers.
