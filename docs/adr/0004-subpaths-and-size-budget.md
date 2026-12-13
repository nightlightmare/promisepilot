# 4. Subpaths and how the size budget is measured in v0.1

- Status: accepted; the size budgets are superseded by ADR 8
- Date: 2026-12-12

## Context

Spec §5/§8 plan the subpaths `.`, `./retry`, `./limiter`, `./timing`, `./testing` and set budgets of
3.5 kB min+gzip for the whole package and 1.2 kB for `retry`. v0.1 ships only the core and retry.
§8 shows flat `exports` entries; the issue asks to keep the template's nested `import`/`require` layout.

## Decision

- Ship `.` (everything so far: `sleep`, `withTimeout`, `anySignal`, errors, `Clock`/`defaultClock`
  and the retry API) and `./retry` (`retry`, `retryable`, `retryOn`, `RetryError`, `StopRetry`, plus
  `AbortError` and `TimeoutError`, which retry can reject with). Core helpers have no subpath of
  their own; the issue's "`promisepilot/core`" means the internal `src/core/` folder.
- `size-limit` measures min+gzip, as the spec does:
  - `.`: 3.5 kB;
  - `./retry: retry()` (`import { retry }`): 1.2 kB, the §5 budget for retry;
  - `./retry` as a whole (with `retryOn` and the error classes): 1.7 kB, to catch regressions.
- The `retryOn` predicates are tree-shakeable and not part of the 1.2 kB retry budget.

## Consequences

Users who only call `retry` pay ≤ 1.2 kB; importing the predicates adds roughly 0.4 kB.
