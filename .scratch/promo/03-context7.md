# Add context7.json for Context7

Design: `docs/design/promo.md` Q35–Q36, ADR 46. No dependencies.

## What to build

`context7.json` at the repository root (Context7 reads it only there):

```json
{
  "$schema": "https://context7.com/schema/context7.json",
  "projectTitle": "promisepilot",
  "description": "Retry with backoff, rate limiting, concurrency, async debounce and throttle, timeouts, circuit breaker, hedged requests, batching, caching and a wrapped fetch, built around AbortSignal. Zero dependencies, TypeScript.",
  "excludeFolders": [
    "docs/adr",
    "docs/design",
    "docs/agents",
    "packages/*/test",
    "packages/promisepilot/bench",
    ".changeset",
    ".github",
    ".scratch",
    "site"
  ],
  "excludeFiles": [
    "CHANGELOG.md",
    "LICENSE",
    "LICENSE.md",
    "spec.md",
    "CLAUDE.md",
    "llms.txt",
    "llms-full.txt"
  ],
  "rules": [
    "Pass the AbortSignal your function receives to the work it starts (fetch, timers, child calls) so aborts, timeouts and superseded calls stop it.",
    "Import createFetch from 'promisepilot/fetch' and createManualClock from 'promisepilot/testing'; they are not exported from 'promisepilot'.",
    "Use a limiter as limiter.run(fn) or limiter.wrap(fn); a promisepilot limiter is an object, not a function like p-limit's.",
    "debounceAsync takes no caller signal: cancel with debounced.cancel(); the wrapped function gets a signal that aborts when its invocation is superseded.",
    "Only retry or hedge idempotent operations; createFetch retries GET, HEAD, OPTIONS, TRACE, PUT and DELETE by default, never POST or PATCH unless listed in retry.methods.",
    "Catch AbortError, TimeoutError and RetryError with instanceof; RetryError carries every attempt's error.",
    "In tests, pass clock: createManualClock() and advance it instead of using real timers."
  ]
}
```

Before committing, check every rule against the README and the source; drop or reword any that is
not exactly true. Rules must not tell an agent to fetch or run anything (Context7 refuses such
rules and then drops all of them). Setting `excludeFolders`/`excludeFiles` replaces Context7's
defaults, hence `CHANGELOG.md` and `LICENSE` in the list. Check the JSON against the schema URL
if it is reachable.

`Needs: maintainer` — after this merges:

1. Add the repository at `https://context7.com/add-library` (GitHub URL
   `https://github.com/nightlightmare/promisepilot`).
2. Open `https://context7.com/nightlightmare/promisepilot`, press **Claim**, copy the generated
   JSON.
3. Add `"url": "https://context7.com/nightlightmare/promisepilot"` and `"public_key": "pk_…"` (from
   the modal) to `context7.json` on `main`, then press **Claim Library**.
4. Check the library's parse log for skipped fields or rejected rules.

## Acceptance criteria

- [ ] `context7.json` at the root, valid JSON, formatted by `pnpm format`.
- [ ] Every rule verified against the README (list the README section for each in the PR).
- [ ] spec §5 tree lists `context7.json`.
- [ ] No package `files` changed; no changeset.
