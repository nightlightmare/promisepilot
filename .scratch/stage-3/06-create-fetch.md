# Stage 3: wrapped fetch (createFetch, promisepilot/fetch)

Stage 3 (`docs/spec.md` §4 and §10 "Wrapped fetch", `docs/design/stage-3.md` Q31–Q44, ADR 30,
ADR 32).

## What to build

- `createFetch(opts)` in `packages/promisepilot/src/fetch/fetch.ts`, returning a function with
  `fetch`'s signature; types `Fetch`, `FetchOptions`, `RequestMeta`, `Runner`.
- Policy order dedupe → retry → limiter → timeout → fetch. `input`/`init` passed through except
  `signal`; a `Request` input cloned per attempt; `opts.fetch` or `globalThis.fetch` read per call.
- Retry on by default (`retries: 2`), `retry: false` disables it; `retry.methods` (default `GET`,
  `HEAD`, `OPTIONS`, `TRACE`, `PUT`, `DELETE`) and `retry.statuses` (default 408, 425, 429, 500,
  502, 503, 504); retryable responses are thrown inside the attempt so `retry` reads
  `Retry-After`; `retryOn.network()` errors retried; a user `shouldRetry` replaces the predicate.
  `init.body` as a `ReadableStream` → one attempt.
- Settling and body cancellation exactly as in §10 / ADR 32 (last response on exhausted statuses,
  `RetryError` on exhausted errors).
- `timeout` per attempt until the headers (`TimeoutError`); `retry.totalTimeout` for the call.
- Signals: `fetch` gets `anySignal(init.signal, attempt signal)`; nothing of ours aborts a
  resolved response; the caller's signal still aborts its body.
- `limiter`: a `Runner` or `(meta) => Runner | undefined`, used by every attempt.
- `dedupe`: off by default; `true | { key }`; `GET`/`HEAD` without body; default key = method,
  URL, sorted headers; `response.clone()` per caller; per-caller abort; the shared call aborts
  when all callers aborted; no caching after settling.
- `onEvent`/`name`: `source: 'fetch'` operations through `src/observe/emit.ts` with
  `http.request.method`, `server.address`, `server.port`, `http.response.status_code`; never the
  full URL.
- New entry point `promisepilot/fetch`; not re-exported from the root.

## Acceptance criteria

- [ ] Unit tests with a fake `fetch` on the manual clock for every rule: idempotent vs
      non-idempotent methods, every default status, network `TypeError`, `Retry-After` seconds and
      date, exhausted statuses resolving with the last response, `RetryError` on exhausted errors,
      `retry: false`, custom `shouldRetry`, stream bodies sent once, `Request` inputs cloned,
      platform `init` options passed through, retried bodies cancelled, timeout per attempt,
      `totalTimeout`, caller abort during each wait and after resolve (body still abortable),
      limiter object and selector function, dedupe join/clone/abort/key rules, events.
- [ ] fast-check: random sequences of statuses, network errors and timeouts: attempts ≤
      `retries + 1`, non-retried methods attempted once, every retried body cancelled, exactly one
      settlement matching ADR 32.
- [ ] Listener-leak test (10 000 calls on one long-lived signal, native `AbortSignal.any`) and
      unhandled-rejection guard on every cancellation path, dedupe included.
- [ ] An integration test against a local `node:http` server (Node only) for body cancellation
      and `Retry-After`.
- [ ] `expectTypeOf`: the result is assignable to `typeof fetch`; `retry` accepts `RetryOptions`
      plus `methods`/`statuses`; `limiter` accepts `Limiter`, `KeyedLimiter#get` and
      `DistributedLimiter#get` results.
- [ ] 100% coverage of `src/fetch/`.
- [ ] `size-limit`: `createFetch` ≤ 2.3 kB including `retry`; whole subpath ≤ 2.3 kB (or an ADR
      with the smallest honest limit).
- [ ] Dist smoke for `./fetch` on Node 20, Bun and Deno.
- [ ] README: `createFetch` becomes the first example after the install line (spec §10), plus a
      "Wrapped fetch" section (defaults, what is retried, settling rules, limiter per host,
      dedupe, observability); spec §10 marked implemented; changeset (core minor).

## Dependencies

Depends on 04 (event emission). Uses only the `Runner` type from 05, which this slice defines
itself if 05 has not landed (the two must export the same structural type).
