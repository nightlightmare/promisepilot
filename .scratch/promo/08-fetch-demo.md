# createFetch demo against an in-browser flaky server: retries, Retry-After, hedging, breaker

Design: `docs/design/promo.md` Q20–Q24, Q28. Depends on 04.

## What to build

Page `/demos/fetch/`, title "A resilient fetch against a flaky server: retries, Retry-After,
hedging, circuit breaker".

- **Flaky server** (`site/src/demos/fetch/server.ts`): a function with `fetch`'s signature passed
  as `createFetch({ fetch })` (a documented option). It returns `new Response(...)` after a
  simulated latency, honours `init.signal`, and is driven by controls: failure rate (0–90 %),
  failure status (503 or 429), `Retry-After` seconds (none, 1, 2, 5), slow tail (share of slow
  responses and their latency) and an outage switch (every request fails). Seeded PRNG with a
  "New seed" button; a request counter.
- **Four scenarios** (tabs, keyboard-operable per the ARIA tabs pattern), each a module whose setup
  is in a `// #region snippet` region shown on the page:
  1. **Retries**: `createFetch({ retry: { retries: 3 }, timeout: 2000, onEvent })` on 503s and
     network errors (`TypeError`).
  2. **Retry-After**: 429 with `Retry-After: 2`; the log shows the backoff equals the header.
  3. **Hedging**: `hedged((signal) => api(url, { signal }), { delay: { percentile: 95, initial: 50 } })`
     on the slow tail; events from `observeHedge`.
  4. **Circuit breaker**: `createBreaker({ failureThreshold: 5, resetTimeout: 5000 })` wrapping the
     call, events from `observeBreaker`; during an outage the log shows `closed → open`,
     `BreakerOpenError` with `retryAfter`, then `half-open` and the trial. Check exact option and
     event names against the README and `src/` before writing.
- "Send 1 request" and "Send 20 requests" buttons; a log of events (time, attempt, status, wait),
  newest first, capped at 200 lines; a summary (succeeded, failed, attempts, requests the server
  saw).
- Below: the README's `## Wrapped fetch` "What is retried" paragraph and links to the README's
  `promisepilot/fetch`, `promisepilot/hedge`, `promisepilot/breaker` API sections.
- No library API changes: hedging and the breaker are composed around `createFetch`.
- Accessibility as in 07 (live region batching, text statuses, reduced motion).

## Acceptance criteria

- [ ] Unit tests with `createManualClock` and a fixed seed: Retries stops after `retries + 1`
      attempts and reports `RetryError`; Retry-After waits exactly the header's seconds;
      a POST is sent once; Hedging sends a second request after the delay and the loser's signal
      is aborted; Breaker rejects with `BreakerOpenError` after the threshold and lets one trial
      through after `resetTimeout`; the server honours abort.
- [ ] Unit test: every scenario module has a snippet region shown verbatim.
- [ ] e2e: each tab's "Send 20 requests" finishes at 0.25× speed or faster within the test
      timeout and the log contains the expected event kinds; axe clean; no request leaves the
      origin.
- [ ] Linked from the home page and nav; `index.md` alternate exists.
- [ ] No library code changed; no changeset.
