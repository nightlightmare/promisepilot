# Stage 3 design: integrations

Design pass for spec §10 "Stage 3: integrations" and issue #6: `promisepilot/fetch`, distributed
rate limiting, OpenTelemetry-compatible event hooks, React hooks, and the repository layout and
release flow that scoped packages need. Stage 4 is decided only where it affects stage 3.

Run as a grilling session: every question lists the options considered and the adopted answer.
The maintainer pre-approved every recommended answer; where a recommendation would have broken a
principle of `docs/spec.md`, the compliant option was adopted instead and the entry says so.
Decisions that are hard to reverse or surprising also have an ADR (28–35).

## Facts checked for this pass

- **Sizes at the start of stage 3** (`pnpm size` on `main`, min+gzip): whole package 5.84 kB of
  6.5 kB; `retry()` 1.2 kB of 1.2 kB; `createLimiter()` 1.24 kB of 1.25 kB; `./limiter` whole
  2.4 kB of 2.45 kB; `debounceAsync()` 762 B; `hedge()` 688 B. The two most-used primitives have
  no room for new code.
- **Changesets** (`@changesets/cli` 3.0.3 in the lockfile): in a workspace, the root
  `package.json` is the *root package* and is never versioned; only workspace packages are. A
  peer-dependency bump of an internal package bumps its dependents (patch) only when the new
  version leaves the declared range (`assemble-release-plan` 7.0.0); `devDependencies` never cause
  a bump.
- **npm Trusted Publishing**: needs npm ≥ 11.5.1 and `id-token: write`; it is configured per
  package, and the package must already exist on the registry before a trusted publisher can be
  added (npm docs, `npm trust`). A new configuration must see its first publish within 2 days.
  Scoped packages publish as restricted unless `access` is `public`.
- **`npm publish` does not rewrite pnpm's `workspace:` protocol**; `pnpm pack` does. The current
  workflow publishes with `npm` because npm performs the OIDC token exchange.
- **Fetch bodies**: a `ReadableStream` request body cannot be replayed (WHATWG fetch #1254);
  string, `Blob`, `BufferSource`, `URLSearchParams` and `FormData` bodies are re-read on every
  `fetch` call; `Request.clone()` tees the body in memory. Streaming request bodies need
  `duplex: 'half'`.
- **Idempotent methods** (RFC 9110 §9.2.2): `GET`, `HEAD`, `OPTIONS`, `TRACE`, `PUT`, `DELETE`.
- **OpenTelemetry**: attribute names are lower-case, dot-namespaced; custom attributes use their
  own namespace (`promisepilot.*`), `otel.*` is reserved; `error.type`, `http.request.method`,
  `http.response.status_code` and `server.address` are stable semantic-convention attributes.
  `@opentelemetry/api` accepts a number of epoch milliseconds as a span start/end time.
- **Upstash**: `@upstash/redis` exposes `eval(script, keys, args)` and `evalsha(sha, keys, args)`;
  `@upstash/ratelimit` is built on Lua scripts. Upstash warns that sliding-window scripts are
  expensive with multi-region replication. `hiett/serverless-redis-http` emulates the Upstash
  REST API on top of a local Redis for tests.
- **Redis clients**: ioredis calls scripts positionally (`eval(script, numKeys, ...keys,
  ...args)`), node-redis v4/v5 as `eval(script, { keys, arguments })` and has camel-case
  `evalSha`; `@upstash/redis` as `eval(script, keys, args)`. Scripts may call `TIME` (effects
  replication is the default since Redis 5 and the only mode since Redis 7).
- **React**: `react-use` and several other libraries already export a `useLatest(value)` hook
  that returns a ref to the latest value.

## A. Repository layout and release

### Q1. Where do the scoped packages live?

- Options: (a) separate repositories; (b) a pnpm workspace in this repository; (c) subpaths of
  `promisepilot` instead of packages.
- **Adopted: (b) a pnpm workspace in this repository.**
- Why: one place for the spec, ADRs, glossary, CI and changesets; integrations change together
  with the core types they implement, and (c) would put third-party peers (`react`,
  `@opentelemetry/api`) into the zero-dependency core.

### Q2. Where does the core package live inside the workspace?

- Options: (a) keep `promisepilot` at the repository root and add `packages/*`; (b) move it to
  `packages/promisepilot/` and make the root a private workspace root.
- **Adopted: (b) move it to `packages/promisepilot/`** (ADR 28).
- Why: changesets never versions the workspace root package, so (a) would stop releasing the core.

### Q3. Which files move, and which stay at the root?

- Options: (a) move everything package-specific (`src`, `test`, `bench`, `scripts/smoke.mjs`,
  `tsdown.config.ts`, `vitest` setup, `size-limit`, `CHANGELOG.md`); (b) move only `src` and `test`.
- **Adopted: (a).** The root keeps repository-wide things only: `docs/`, `GLOSSARY.md`,
  `CLAUDE.md`, `.changeset/`, `.github/`, lint/format config, a base `tsconfig.json`, the root
  `README.md`, `LICENSE`, and dev tooling in the private root `package.json`.
  `scripts/coverage-badge.mjs` and the new `scripts/release.mjs` stay at the root.
- Why: every package is then self-contained (build, test, size, smoke) and runs the same scripts.

### Q4. Which README does npm show for the core?

- Options: (a) move the README into `packages/promisepilot/` and leave a short root README;
  (b) keep the full README at the root and copy it (and `LICENSE`) into the package at pack time;
  (c) a symlink.
- **Adopted: (b).** A `prepack` script in `packages/promisepilot` copies `../../README.md` and
  `../../LICENSE`; the copies are git-ignored. Scoped packages keep their own `README.md`
  (and get `LICENSE` copied the same way).
- Why: the GitHub landing page stays the full core README with one source of truth; symlinks are
  not reliably packed or rendered.

### Q5. What are the packages called?

- Options: (a) `@promisepilot/redis`, `@promisepilot/upstash`, `@promisepilot/otel`,
  `@promisepilot/react` as in the roadmap; (b) the same without `@promisepilot/upstash`, with
  Upstash supported by `@promisepilot/redis`.
- **Adopted: (b)** (ADR 34). `@promisepilot/upstash` is not created in stage 3.
- Why: all three clients (ioredis, node-redis, `@upstash/redis`) run the same Lua script through
  `eval`/`evalsha`; a second package would duplicate the script and double the release, scope and
  trusted-publisher work for a five-line adapter. The README and npm keywords name Upstash.

### Q6. Who creates the npm scope?

- **Adopted: the maintainer.** `Needs: maintainer — create the npm organization "promisepilot"
  (free plan, public packages) so that "@promisepilot/*" can be published.` It must exist before
  the first scoped package is published (issue draft 03).

### Q7. How are packages versioned?

- Options: (a) independent versions (changesets default); (b) one fixed version group.
- **Adopted: (a) independent.** Every new package starts at `0.1.0`.
- Why: a React or Redis fix should not release the core, and the core ships one feature per minor
  release (stage-2 rule), which a fixed group would force on every package.

### Q8. How do integrations depend on the core?

- Options: (a) `dependencies: { promisepilot }`; (b) `peerDependencies` with a caret range
  (`^0.4.0`); (c) `peerDependencies` with a wide range `>=0.N.0 <1`, plus `workspace:*` in
  `devDependencies`.
- **Adopted: (c)** (ADR 29). `N` is the first core minor with the API the package needs.
- Why: one copy of the core per app (error classes are compared with `instanceof`); a caret range
  on `0.x` would break with every core minor; changesets 3 bumps a dependent only when the new core
  leaves its range, so in-range core releases do not release integrations.

### Q9. How does the release workflow publish several packages?

- Options: (a) `changeset publish`; (b) a repository script that walks the public workspace
  packages and runs `pnpm pack` then `npm publish <tarball>` for each unpublished version; (c)
  `pnpm publish -r`.
- **Adopted: (b)** (ADR 29). `scripts/release.mjs`, run by `.github/workflows/release.yml` on
  every push to `main`:
  1. list the non-private packages under `packages/` in dependency order (the core first);
  2. for each, if `npm view <name>@<version>` fails: `pnpm pack` (rewrites `workspace:` ranges,
     runs `prepack`), check the packed manifest has no `workspace:` range, `npm publish <tgz>`
     (OIDC, provenance and `access: public` from `publishConfig`);
  3. for each, if no GitHub release `<name>@<version>` exists: tag that commit and create the
     release from the package's `CHANGELOG.md` section.
- Why: npm does the OIDC exchange (the reason the current workflow uses `npm`), `pnpm pack` is the
  only step that rewrites `workspace:` ranges, and checking "published" and "released" separately
  makes a re-run finish whatever a failed run left (including a first publish done by hand).

### Q10. What do tags and GitHub releases look like?

- Options: (a) keep `v<version>` for the core and add `<name>@<version>` for others; (b)
  `<name>@<version>` for every package from the next release on.
- **Adopted: (b).** Existing `v0.1.0` stays; the next core release is tagged `promisepilot@0.2.0`.
- Why: one unambiguous scheme (the changesets monorepo convention); `v0.2.0` would not say which
  package.

### Q11. How does Trusted Publishing extend to new packages?

- Options: (a) a long-lived npm token for first publishes; (b) the maintainer publishes each new
  package's first version by hand, then adds its trusted publisher; (c) a placeholder `0.0.0`
  publish.
- **Adopted: (b).** For each scoped package, when its first version PR (`0.1.0`) lands: the
  maintainer runs `pnpm pack` and `npm publish <tgz>` locally from that commit, then configures
  the trusted publisher (repository `nightlightmare/promisepilot`, workflow `release.yml`, no
  environment) with the npm website or `npm trust github`. The release workflow then sees the
  version on npm and only creates the tag and GitHub release. Every later version goes through
  OIDC. `Needs: maintainer` (issue draft 03).
- Why: npm cannot attach a trusted publisher to a package that does not exist; (a) reintroduces
  a secret, (c) publishes a useless version that stays forever.

### Q12. How does CI change?

- **Adopted:**
  - `check` (Node 24): install, `lint`, `format:check`, `typecheck` once at the root; then
    `pnpm -r coverage`, `pnpm -r build`, `pnpm -r size`, `pnpm -r check:publish` (publint and attw
    on the packed tarball), and the core smoke test;
  - `test-node` (22, 24): `pnpm -r test`;
  - `smoke` (Node 20, Bun, Deno): the core's `dist` as today, plus the scoped packages' `dist`
    imported with the core (a smoke script per package);
  - `redis` (new): service containers `redis:7`, `valkey/valkey:8` and
    `hiett/serverless-redis-http` (Upstash REST emulator); integration tests of
    `@promisepilot/redis` with ioredis, node-redis and `@upstash/redis`;
  - `react` (new): the React package's tests on React 18 and 19.
  - Path filters are not used: the whole workspace is small and every job stays under a few
    minutes.

### Q13. How is tooling shared?

- **Adopted:** one root `devDependencies` set (tsdown, vitest, oxlint, oxfmt, size-limit,
  changesets, publint, attw, fast-check, TypeScript); a root `tsconfig.base.json` every package
  extends; a root `vitest.config.ts` with `test.projects: ['packages/*']`; every package has its
  own `tsdown.config.ts`, `size-limit` list and scripts (`build`, `test`, `coverage`, `size`,
  `check:publish`, `smoke`). Package-specific dev dependencies (React, Testing Library,
  `@opentelemetry/*`, Redis clients) live in that package.
- Why: one lockfile and one version of each tool; per-package configs keep budgets and entry points
  next to the code.

### Q14. What coverage bar applies to the new code?

- Options: (a) the configured 90% threshold; (b) 100% as the stage-2 test bar says.
- **Adopted: (b)** for every new package (`thresholds` 100 in its vitest project) and for new core
  modules (acceptance criterion, as in stage 2). Redis integration tests are not needed for 100%:
  the script runner is unit-tested with recorded client shapes.

### Q15. Module formats and runtimes for the new packages?

- **Adopted:** ESM and CJS with types, like the core (`tsdown`, `platform: 'neutral'`,
  `target: 'es2022'`), `sideEffects: false`, `engines.node >= 20`. Runtime support: the new core
  subpaths use no Node APIs (browsers, Deno, Bun, Workers); `@promisepilot/redis` runs wherever the
  given client runs (Upstash: edge runtimes too); `@promisepilot/otel` wherever
  `@opentelemetry/api` runs; `@promisepilot/react` in browsers and under SSR.

### Q16. Are the new core subpaths re-exported from the root?

- Options: (a) yes, as every stage-2 subpath; (b) no: `./fetch`, `./observe` and `./distributed`
  are subpath-only, like `./testing`.
- **Adopted: (b)** (ADR 30). The whole-package budget stays 6.5 kB.
- Why: 0.66 kB are left; the three subpaths need about 1.5 kB of their own code. They are
  integration layers imported where they are needed, and subpath imports are the documented style.

### Q17. One minor release per feature, as in stage 2?

- **Adopted: yes**, per package: each core feature (`observe`, `distributed`, `fetch`) is its own
  core minor release; each scoped package starts at `0.1.0` with its own first release. The
  layout and release-flow changes ship with no core release (no changeset: nothing published
  changes, except the README copy which is identical).

## B. Observability: `promisepilot/observe`

### Q18. Where do the event hooks live?

- Options: (a) an `onEvent` option on every primitive (`retry`, `createLimiter`, `createBreaker`,
  `hedge`, ...); (b) opt-in **observers** in a new subpath that wrap a primitive or an instance
  and emit events, with no change to the primitives; (c) only in `@promisepilot/otel`.
- **Adopted: (b)** (ADR 31). The callback is still called `onEvent`.
- Why: (a) would break two principles: `retry()` and `createLimiter()` are at their budgets, and
  ADR 15 forbids new branches inside `createLimiter` ("limiter extensions are opt-in objects and
  factories"). Everything the events need is observable from outside: retry's `fn` gets the
  attempt number and `onRetry` reports every pause, a limiter task's start is the call of its
  `fn`, a breaker rejects without calling `fn`. (b) costs nothing for users who do not observe,
  and composes like every other primitive. (c) would tie the hooks to OpenTelemetry.

### Q19. Which primitives get observers in stage 3?

- **Adopted:** `observeRetry`, `observeHedge`, `observeLimiter`, `observeKeyedLimiter`,
  `observeBreaker`, plus `createFetch`'s own `onEvent` option (Q41). Timing functions, `batch`,
  `dedupe`, `mapLimit` and the distributed limiter get none yet.
- Why: those are the operations with attempts and waits worth tracing; the rest can follow on
  demand without changing the event model.

### Q20. What is the event model?

- Options: (a) free-form events per primitive; (b) one model for every source: an **operation**
  (one call) emits `start`, then any number of `wait` and `attempt` events, then exactly one
  `finish`.
- **Adopted: (b)** with the four types from the roadmap. `start` is emitted when the call is made;
  `wait`, `attempt` and `finish` when the thing they describe **ends**, with its duration.
- Why: a span is "start … finish"; reporting waits and attempts at their end gives their duration
  and outcome in one event, and OpenTelemetry accepts explicit past timestamps.

### Q21. What does an event look like?

- **Adopted:**

  ```ts
  interface PilotEvent {
    type: 'start' | 'wait' | 'attempt' | 'finish';
    id: number;          // operation id, unique per process; joins the events of one call
    time: number;        // clock.now() when it happened (ended), ms
    error?: unknown;     // on a failed attempt or finish
    attributes: Record<string, string | number | boolean>;
  }
  ```

  Attributes are flat, OpenTelemetry `AttributeValue`-compatible primitives, named in the
  `promisepilot.*` namespace plus stable semantic-convention names (`error.type`, HTTP ones).
- Why: an adapter can pass `attributes` to any OpenTelemetry API unchanged; `error` keeps the
  original value for `recordException` without stringifying it in the core.

### Q22. Which attributes are emitted?

- **Adopted** (absent when not applicable):
  - every event: `promisepilot.source` (`retry`, `hedge`, `limiter`, `keyed_limiter`, `breaker`,
    `fetch`), `promisepilot.name` (the observer's `name` option);
  - `wait`: `promisepilot.wait.kind` (`queue` for a limiter queue, `backoff` for a retry pause),
    `promisepilot.duration_ms`;
  - `attempt`: `promisepilot.attempt` (1-based; the primary of a hedge is 1),
    `promisepilot.duration_ms`, `promisepilot.outcome`, `error.type` when it failed;
  - `finish`: `promisepilot.outcome`, `promisepilot.duration_ms` (from `start`),
    `promisepilot.attempts` (attempts started), `error.type` when it failed;
  - breaker `start`: `promisepilot.breaker.state` (state at the call);
  - keyed limiter: `promisepilot.key` only if `keyAttribute` is given (keys may be personal data);
  - fetch (Q41): `http.request.method`, `server.address`, `server.port` on `start`;
    `http.response.status_code` on `attempt` and `finish` when a response arrived.
- `error.type` is the error's `name` (`TimeoutError`, `TypeError`, ...) or, for a thrown
  `Response`, its status as a string.

### Q23. What outcomes exist?

- **Adopted:** `success`, `error`, `aborted` (an `AbortError`), `timeout` (a `TimeoutError`),
  `rejected` (refused without running: `BreakerOpenError`, `QueueClearedError`). Classified by the
  error's `name`, not `instanceof`, so observers bundle no error classes.

### Q24. When is a `wait` reported, and which waits?

- Options: (a) when it begins, with the planned delay; (b) when it ends, with the measured
  duration.
- **Adopted: (b)**, and only waits longer than 0 ms. A retry pause is measured from `onRetry` to
  the next attempt; a limiter queue wait from `run` to the call of `fn`. A wait cut short by an
  abort is not reported; the `finish` (`aborted`) is.
- Why: measured durations are what dashboards need, and a planned backoff can be cut by an abort.
  Rate-limit waits inside a limiter are indistinguishable from queue waits from the outside, so
  both are `queue`.

### Q25. How do observers propagate tracing context into attempts?

- Options: (a) not at all; (b) an optional `around(info, fn)` hook the observer calls around every
  attempt, so an adapter can run it inside a span's context.
- **Adopted: (b).** An observer is `OnEvent | { onEvent: OnEvent; around?: <T>(info:
  { id: number; attempt: number; attributes: PilotAttributes }, fn: () => T) => T }`.
- Why: without it, HTTP client spans of an attempt (fetch auto-instrumentation) cannot nest under
  the operation; with a plain function nothing changes.

### Q26. What if `onEvent` throws?

- Options: (a) let it propagate into the operation; (b) catch and ignore; (c) rethrow
  asynchronously.
- **Adopted: (b)**, documented: observation never changes the observed outcome. `around` is
  different: it runs the attempt, so an exception from it is that attempt's failure.
- Why: (a) lets a logging bug fail requests; (c) crashes Node through `uncaughtException`
  (`reportError` is not available in Node).

### Q27. What are the observer signatures?

- **Adopted:**

  ```ts
  // promisepilot/observe
  type ObserveOptions = { name?: string; clock?: Clock };
  function observeRetry(observer: Observer, opts?: ObserveOptions): typeof retry;
  function observeHedge(observer: Observer, opts?: ObserveOptions): typeof hedge;
  function observeLimiter(limiter: Limiter, observer: Observer, opts?: ObserveOptions): Limiter;
  function observeKeyedLimiter<Key>(limiter: KeyedLimiter<Key>, observer: Observer,
    opts?: ObserveOptions & { keyAttribute?: (key: Key) => string | undefined }): KeyedLimiter<Key>;
  function observeBreaker(breaker: Breaker, observer: Observer, opts?: ObserveOptions): Breaker;
  ```

- Why: function primitives get an observed drop-in function, instances an observed drop-in
  instance (every other member delegates; `wrap` and `get` go through the observed `run`). Separate
  functions tree-shake; one `observe()` object would not.

### Q28. How do observers interact with abort and cleanup?

- **Adopted:** observers add no `abort` listeners and no timers; they only wrap `fn`, `onRetry` and
  the returned promise. An operation aborted while queued emits `start` and `finish` (`aborted`)
  only. Every `start` has exactly one `finish`, including synchronous throws and already aborted
  signals.

### Q29. Which clock gives `time`, and what is an `id`?

- **Adopted:** `time` is `opts.clock.now()` (default `Date.now()`), epoch ms, which OpenTelemetry
  accepts as a timestamp. `id` is a module-level counter shared by all observers, so ids are
  unique per process and cheap.

### Q30. Size budgets for `./observe`?

- **Adopted** (min+gzip, typical import + full subpath rule): `observeLimiter` ≤ 0.45 kB;
  `observeRetry` ≤ 1.6 kB including `retry`; `./observe` whole ≤ 2.3 kB (includes `retry` and
  `hedge`). If an honest implementation does not fit, its ADR records the smallest limit.

## C. `promisepilot/fetch`

### Q31. What is the API?

- **Adopted:**

  ```ts
  type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  function createFetch(opts?: FetchOptions): Fetch;
  ```

  The result has `fetch`'s signature, so it drops in wherever a `fetch` is accepted (composition
  principle). Per-call overrides are not added to `init`: create another instance.

### Q32. Which `fetch` does it call?

- **Adopted:** `opts.fetch`, else `globalThis.fetch` looked up at every call (so mocks and
  polyfills installed later are used). `input` and `init` are passed through unchanged except
  `signal`, so platform options (`dispatcher` in Node, `next` in Next.js, `cf` in Workers) survive.
  A `Request` input is never consumed: every attempt sends `input.clone()`.

### Q33. In what order are the policies applied?

- Options: (a) limiter outside retry (slot held through backoff); (b) dedupe → retry → limiter →
  timeout → fetch.
- **Adopted: (b)** (ADR 32).
- Why: each attempt hits the server, so each attempt takes a limiter slot and counts against the
  rate; no slot is held during backoff; dedupe outermost joins identical calls before any work.

### Q34. Is retry on by default?

- Options: (a) every policy opt-in; (b) retry on by default, the rest opt-in.
- **Adopted: (b).** Default `retries: 2`, retry's backoff defaults, `Retry-After` honoured (the
  thrown `Response`'s headers are read by `retry`'s default `retryAfter`). `retry: false` turns it
  off; `retry: { ...RetryOptions, methods?, statuses? }` tunes it.
- Why: "ready-made policies" is the point of `createFetch`; a timeout or dedupe default could
  break valid uses (long downloads, per-user responses), a bounded retry of idempotent requests
  cannot.

### Q35. What is retried?

- **Adopted:** a failed attempt is retried when the request method is in `retry.methods` (default
  the idempotent methods `GET`, `HEAD`, `OPTIONS`, `TRACE`, `PUT`, `DELETE`) and either the
  response status is in `retry.statuses` (default 408, 425, 429, 500, 502, 503, 504, as
  `retryOn.status()`) or the error matches `retryOn.network()` (which includes our
  `TimeoutError`). A user `shouldRetry` replaces that predicate and sees the thrown `Response` or
  error.
- Why: retrying `POST` can duplicate side effects; users opt in per instance.

### Q36. What happens with request bodies?

- **Adopted:** bodies the platform re-reads (string, `Blob`, `BufferSource`, `URLSearchParams`,
  `FormData`) are sent again as is; a `Request` input is cloned per attempt (its body is teed and
  buffered); an `init.body` that is a `ReadableStream` disables retries for that call (one
  attempt).
- Why: a stream cannot be replayed without buffering it, which the fetch standard deliberately
  avoids; silently buffering a large upload would be a surprise.

### Q37. What does a call settle with?

- **Adopted:**
  - a response, of any status, that is not retried resolves the call, like `fetch`;
  - when retries run out on a retryable status, the call **resolves with the last `Response`**
    (callers keep checking `res.ok`);
  - when retries run out on an error, it rejects with `RetryError` (`attempts`, `cause` = last
    error), as `retry` does;
  - a non-retryable error rejects as is; an abort rejects with `AbortError`, `retry.totalTimeout`
    with `TimeoutError`.
- Why: HTTP statuses are values in `fetch` and stay values; failures keep the core's typed errors.
  No `HttpError` class is added.

### Q38. What happens to responses that are retried?

- **Adopted:** their body is cancelled (`res.body?.cancel()`, errors ignored) before the pause.
- Why: an unread body keeps a connection busy in undici and in browsers.

### Q39. What does `timeout` cover?

- Options: (a) the whole call; (b) every attempt until the response headers arrive; (c) the body
  too.
- **Adopted: (b)**: `timeout` is the attempt timeout (`TimeoutError`, retried as a network
  failure); `retry.totalTimeout` bounds the whole call. Reading the body is not covered.
- Why: `fetch` resolves at the headers; a body timeout would need wrapping the stream, and callers
  can pass their own `signal` for that.

### Q40. How are signals handled?

- **Adopted:** `init.signal` is honoured during waits (dedupe, limiter queue, backoff) and passed
  to `fetch` combined (`anySignal`) with the attempt's timeout signal. Once the call resolved,
  nothing of ours aborts the response (the timeout timer is cleared), but the caller's signal still
  aborts the body. With native `AbortSignal.any` nothing stays attached; with the fallback (old
  browsers) the combined signal keeps one listener on the caller's signal until that signal
  aborts or is collected, because disposing it would make the body unabortable (ADR 32).

### Q41. How is a limiter given, and how does `onEvent` work?

- **Adopted:**
  - `limiter?: Runner | ((request: RequestMeta) => Runner | undefined)` with
    `Runner = { run<T>(fn: (signal: AbortSignal) => Promise<T>, opts?: { signal?: AbortSignal }):
    Promise<T> }` and `RequestMeta = { method: string; url: URL; headers: Headers }`. A `Limiter`,
    `keyed.get(host)` and `distributed.get(key)` all are runners; the function picks one per call
    (for example per host) or none.
  - `onEvent?: Observer` emits `source: 'fetch'` events with the HTTP attributes of Q22 (no full
    URL: query strings carry secrets). `name` sets `promisepilot.name`.
- Why: a structural `Runner` accepts every limiter kind without type sniffing; per-host limits are
  the common case. The type lives in `src/core/runner.ts` and is exported from `./fetch` and
  `./distributed`.

### Q42. How does dedupe work?

- Options: (a) reuse the core `dedupe`; (b) a fetch-aware join.
- **Adopted: (b), off by default.** `dedupe: true | { key?: (request: RequestMeta) => string }`.
  Only `GET` and `HEAD` without a body are joined; the default key is the method, the URL and all
  request headers (sorted), so different credentials never share a response. Concurrent calls with
  the same key share one underlying call; every caller gets its own `response.clone()`. A caller
  that aborts rejects at once; the shared call aborts only when all its callers have aborted (as
  in `batch`). Nothing is cached after the call settles.
- Why: the core `dedupe` has no abort semantics and would hand out one `Response` whose body can be
  read once.

### Q43. Size budget for `./fetch`?

- **Adopted:** `import { createFetch } from 'promisepilot/fetch'` ≤ 2.3 kB (includes `retry`,
  `retryOn`, the timeout guard and `anySignal`); the whole subpath has the same limit (it exports
  only `createFetch`, the types and the error classes).

### Q44. Is `createFetch` the README's main example?

- **Adopted: yes**, as the roadmap says: the README opens with a `createFetch` example after the
  install line; the existing sections follow unchanged.

## D. Distributed rate limit: `promisepilot/distributed`

### Q45. Can a store plug into `createLimiter({ rate })`?

- Options: (a) make `RateStrategy` async; (b) a separate distributed limiter that composes with a
  local one.
- **Adopted: (b)** (ADR 33).
- Why: `RateStrategy` is synchronous with an internal shape (ADR 20), and making the limiter's
  drain loop async would break its budget and the "no new branches in `createLimiter`" rule.

### Q46. What is the `RateStore` interface?

- Options: (a) `increment(key, window): Promise<number>` as in the roadmap; (b)
  `take(key, rule): Promise<number>`: atomically, if a start is allowed, record it and return `0`,
  else record nothing and return the ms to wait.
- **Adopted: (b)**, with `rule = { limit: number; interval: number }`.
- Why: a bare increment also counts refused starts, so waiting callers would eat the quota they
  wait for; (b) mirrors the local rate state (`take(now)`, ADR 20), and an object `rule` can later
  grow a token-bucket variant without changing the method.

### Q47. What does the limit mean?

- **Adopted:** the sliding window of `{ limit, interval }`, as locally: across all processes that
  share a store and a key, at most `limit` starts in any `interval` ms, measured by the store's
  clock (Redis server time), not by the processes' clocks.
- Why: the same words mean the same thing locally and distributed; one clock avoids skew between
  machines.

### Q48. What is the API?

- **Adopted:**

  ```ts
  // promisepilot/distributed
  interface RateStore { take(key: string, rule: { limit: number; interval: number }): Promise<number> }
  function createDistributedLimiter(opts: {
    store: RateStore;
    limit: number;            // integer ≥ 1
    interval: number;         // ms, finite > 0
    prefix?: string;          // default 'promisepilot:'; the store key is prefix + key
    failOpen?: boolean;       // default false
    clock?: Clock;
  }): DistributedLimiter;
  interface DistributedLimiter {
    run<T>(key: string, fn: (signal: AbortSignal) => Promise<T>, opts?: { signal?: AbortSignal }): Promise<T>;
    get(key: string): Runner;  // run bound to key, for createFetch and wrappers
  }
  function memoryRateStore(opts?: { clock?: Clock }): RateStore;
  ```

  A global limit uses one constant key. Concurrency is not distributed: compose a local
  `createLimiter` (`local.wrap(...)` around `remote.run`).

### Q49. How do local callers wait?

- **Adopted:** per key, callers queue locally in FIFO order and only the head calls `take`, so one
  request per key is in flight per process. A wait is one timer for the returned ms, then the head
  calls `take` again; nothing runs while no caller waits (no timers, the per-key queue is dropped
  when empty). An aborted waiter leaves the queue at once; if the head aborts while its `take` is in
  flight and that `take` returns `0`, the recorded start is handed to the next waiter (or lost if
  none). No jitter: processes may call `take` at the same moment at a window edge, and all but the
  allowed ones wait again.
- Why: without a local queue, N waiting callers would poll the store N times per window.

### Q50. What if the store fails?

- Options: (a) reject the task with the store's error; (b) run the task anyway (fail open).
- **Adopted: (a) by default; `failOpen: true` gives (b).** Waiters behind a failed head do not all
  fail: each tries `take` in turn.
- Why: predictable errors; whether an outage may exceed a third-party quota is the user's call.

### Q51. Is a `memoryRateStore` in the core?

- **Adopted: yes**, the reference implementation of the contract (sliding window on the injected
  clock), for tests and single-process use. The Redis store is tested against the same contract
  suite.

### Q52. Size budgets for `./distributed`?

- **Adopted:** `createDistributedLimiter` ≤ 0.7 kB; `memoryRateStore` ≤ 0.35 kB; whole subpath
  ≤ 0.9 kB.

## E. `@promisepilot/redis`

### Q53. Which clients are supported, and how?

- **Adopted:** `redisStore(client, opts?)` accepts ioredis (and iovalkey), node-redis v4/v5 and
  `@upstash/redis`, detected by shape: camel-case `evalSha` → node-redis, `defineCommand` →
  ioredis, otherwise `eval(script, keys, args)` / `evalsha(sha, keys, args)` (`@upstash/redis` and
  any client wrapped to that shape). The package has no runtime dependencies; clients are not
  peers (the user passes an instance).
- Why: zero dependencies and no version coupling to clients; detection covers the three clients
  people use.

### Q54. What algorithm does the script use?

- Options: (a) fixed window `INCR` + `PEXPIRE`; (b) sliding-window counter (two windows,
  approximate); (c) sliding-window log in a sorted set; (d) GCRA.
- **Adopted: (c)** (ADR 34): one key per limit; `TIME` for now; drop entries older than
  `interval`; if fewer than `limit` remain, add `now` (with a unique member) and `PEXPIRE` the key
  to `interval`, return 0; else return `oldest + interval - now` rounded up to whole ms.
- Why: it is exactly the local semantics (Q47); (a) allows `2 × limit` across a boundary, (b) is
  approximate, (d) is a token bucket. Memory is `O(limit)` per key, fine for API-quota sized limits;
  the README says so.

### Q55. How is the script sent?

- **Adopted:** `EVALSHA` with the script's SHA-1 precomputed at build time (a unit test checks it
  against the script text), `EVAL` on a `NOSCRIPT` error. Single key, so Redis Cluster works; the
  prefix may contain a hash tag.

### Q56. Which servers are supported?

- **Adopted:** Redis ≥ 7, Valkey ≥ 7.2, Upstash (single region recommended; multi-region works but
  is costlier per Upstash's own docs).

### Q57. How is it tested?

- **Adopted:** unit tests with recorded client shapes (100% coverage); integration tests in CI
  against Redis 7, Valkey 8 and the Upstash REST emulator, sharing the `RateStore` contract suite
  with `memoryRateStore`; a concurrency test where many clients take on one key and the recorded
  server times never hold more than `limit` starts in any `interval`. A real Upstash database is
  optional: `Needs: maintainer — an Upstash database and its REST URL/token as repository secrets,
  only if a live Upstash smoke test is wanted.`

### Q58. Budget?

- **Adopted:** `import { redisStore }` ≤ 0.8 kB min+gzip (the Lua source is most of it).

## F. `@promisepilot/otel`

### Q59. What is the API?

- **Adopted:** `otelObserver(opts?: { tracer?: Tracer; tracerName?: string /* default
  '@promisepilot/otel' */ }): Observer`. Peer dependencies: `@opentelemetry/api` `^1.9.0` and
  `promisepilot`.

### Q60. How do events map to OpenTelemetry?

- **Adopted:** one span per operation (`start` → `finish`), kind `INTERNAL`, named by
  `promisepilot.name` or `promisepilot.<source>`, parented on `context.active()` at `start`, with
  `start`'s attributes; one child span per attempt, started in `around` (so the attempt runs in its
  context and HTTP client spans nest under it) and ended by the `attempt` event; `wait` events
  become span events named `promisepilot.wait` with their attributes at the wait's start time.
  Outcomes `error`, `timeout` and `rejected` set status `ERROR` and record the exception;
  `aborted` leaves the status unset. Spans are ended with the events' `time`.
- Why: spans for operations and attempts are what trace views show; waits are point-in-time facts
  on the operation.

### Q61. How does it avoid leaks?

- **Adopted:** open spans live in a `Map` keyed by `id` and are removed at `finish`; events for an
  unknown `id` are ignored. A memory test runs 100 000 operations and checks the map is empty.

### Q62. Metrics?

- **Adopted: not in stage 3.** The event model already carries what histograms of waits and
  attempts need; a metrics adapter can follow on demand.

### Q63. Budget and tests?

- **Adopted:** ≤ 0.6 kB min+gzip with `@opentelemetry/api` external. Tests use
  `@opentelemetry/sdk-trace-base` with an in-memory exporter and the async-hooks context manager.

## G. `@promisepilot/react`

### Q64. What are the hooks called?

- Options: (a) `useDebouncedAsync`, `useLatest` as in the roadmap; (b) `useDebouncedAsync`,
  `useLatestAsync`.
- **Adopted: (b)** (ADR 35).
- Why: `useLatest(value)` is a widespread ref hook (react-use and others); the same name with a
  different meaning invites wrong imports. `…Async` pairs the two hooks.

### Q65. What do they return?

- Options: (a) the wrapped function returning a promise; (b) state plus a `run` that returns
  nothing.
- **Adopted: (b)** (ADR 35):

  ```ts
  type AsyncState<T> = { status: 'idle' | 'pending' | 'success' | 'error'; data: T | undefined; error: unknown };
  function useDebouncedAsync<A extends unknown[], T>(fn: (...args: [...A, AbortSignal]) => Promise<T>,
    wait: number, opts?: { leading?: boolean; trailing?: boolean; maxWait?: number; clock?: Clock }):
    AsyncState<T> & { run(...args: A): void; cancel(): void; flush(): void };
  function useLatestAsync<A extends unknown[], T>(fn: (...args: [...A, AbortSignal]) => Promise<T>):
    AsyncState<T> & { run(...args: A): void; cancel(): void };
  ```

  Both accept functions without a signal parameter (the overloads of ADR 12). `clock` is passed
  to `debounceAsync`, so tests drive the debounce with the manual clock as everywhere else
  (`latest` has no timers and needs none).
- Why: with (a), the common `search(q).then(setItems)` rejects with `AbortError` on every
  supersede and on unmount, which is an unhandled rejection unless every caller catches; (b) keeps
  stale results out of state by construction.

### Q66. How does the state change?

- **Adopted:** `run` sets `pending` at once (also while a debounce waits); a success sets
  `success` and `data`, clearing `error`; a failure sets `error` and keeps the last `data`.
  Superseded, cancelled and unmounted invocations never touch state, and an `AbortError` is never
  stored. `cancel()` aborts and returns to the last settled status (`idle` if none).

### Q67. Identity, options and unmount?

- **Adopted:** `run`, `cancel` and `flush` are stable for the component's life; `fn` is read from a
  ref at invocation, so a new closure every render does not reset the debounce. Changing `wait` or
  an option cancels and recreates the inner function. Unmount cancels (aborting the running
  invocation); StrictMode's mount–unmount–mount recreates it on the second mount.

### Q68. SSR and React Server Components?

- **Adopted:** the bundle starts with `'use client'`; nothing runs during render (no timers, no
  calls), so server rendering returns `idle` state; calling `run` during render is unsupported.

### Q69. Versions, tests and budget?

- **Adopted:** peers `react >=18` and `promisepilot`; tests with Testing Library and happy-dom on
  React 18 and 19, on the manual clock; budgets with `react` external: `useDebouncedAsync` ≤ 1.3 kB
  including `debounceAsync`, `useLatestAsync` ≤ 1.0 kB including `latest`, whole package ≤ 1.5 kB.

## H. Stage 4 as far as it affects stage 3

### Q70. Where does the codemod go?

- Options: (a) an unscoped `promisepilot-migrate` package; (b) `@promisepilot/migrate` with a
  `promisepilot-migrate` bin, in `packages/migrate`.
- **Adopted: (b).** Run as `npx @promisepilot/migrate`; it reuses the scope and the release flow.
  The codemod itself is not designed here.

### Q71. Do the comparison benchmarks or the article change stage 3?

- **Adopted: no.** The benchmarks move with the core into `packages/promisepilot/bench`; the
  comparison with p-* and bottleneck extends them in stage 4. The article's demo is not part of the
  workspace.

## I. Tests across stage 3

### Q72. Which properties are tested with fast-check?

- **Adopted:**
  - observers: for random operations (outcomes, waits, aborts), every `start` has exactly one
    `finish`, ids are unique, attempts are numbered 1..n, events of an operation are in time order,
    and the observed result equals the unobserved one;
  - `createFetch`: for random sequences of statuses, network errors and timeouts, attempts ≤
    `retries + 1`, a method outside `retry.methods` is attempted once, every retried response body
    is cancelled, the call settles exactly once with the outcome of Q37;
  - distributed limiter: with N simulated processes sharing one `memoryRateStore` and random
    arrivals and aborts, no window of `interval` ms holds more than `limit` starts, every task
    settles once, and no timer is left once all settled.

### Q73. Leak and reliability tests?

- **Adopted:** the listener-leak test (10 000 operations on one long-lived signal) for
  `createFetch`, the distributed limiter and every observer; the unhandled-rejection guard on every
  cancellation path; a memory test for `@promisepilot/otel`'s span map and the distributed
  limiter's per-key queues.

## J. Docs

### Q74. What documentation does each slice update?

- **Adopted:** `docs/spec.md` (§4, §5, §8 and §10 are updated by this design pass; each slice
  marks its item implemented and records measured sizes), an ADR when an open detail is decided,
  `GLOSSARY.md` terms, the README (core sections; `createFetch` first), every scoped package's own
  README, and a changeset for every released package.
