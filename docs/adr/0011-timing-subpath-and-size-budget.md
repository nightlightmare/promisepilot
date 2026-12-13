# 11. The ./timing subpath and its size budgets

- Status: accepted
- Date: 2026-12-13

## Context

Spec §5/§8 plan a `./timing` subpath but §5 sets no budget for it. ADR 8 says each module's budget
applies to its typical import and each whole subpath gets its own limit, under a 4.5 kB package
budget.

## Decision

- `./timing` exports `debounceAsync`, `throttleAsync`, `latest`, `dedupe`, `AbortError` and the
  `DebouncedFn`, `DebounceOptions`, `ThrottleOptions` and `DedupeOptions` types; the root re-exports
  all of them.
- `size-limit` budgets (min+gzip), measured at v0.3:
  - `import { debounceAsync } from 'promisepilot/timing'` (the typical import): **0.9 kB**
    (765 B);
  - `./timing` as a whole: **1.2 kB** (1.04 kB).
- The whole package is 3.78 kB of its 4.5 kB budget.

## Consequences

About 0.7 kB is left in the package budget for `promisepilot/testing` (v0.4), which has its own
entry point and does not count against `.` unless the root re-exports it.
