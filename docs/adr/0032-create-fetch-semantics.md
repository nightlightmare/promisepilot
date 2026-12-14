# 32. createFetch: policy order, what is retried, and what a call settles with

- Status: accepted
- Date: 2026-12-14

## Context

The roadmap asks for `createFetch({ retry, limiter, timeout, dedupe })` returning a wrapped
`fetch` with ready-made policies. `fetch` resolves for every HTTP status, rejects with a
`TypeError` on network failures, can carry a body that cannot be replayed (a `ReadableStream`),
and resolves at the response headers while the body is still streaming. Platforms add their own
`init` options (`dispatcher` in Node, `next` in Next.js, `cf` in Workers).

## Decision

- **Shape.** `createFetch(opts)` returns a function with `fetch`'s signature. `input` and `init`
  are passed through unchanged except `signal`; a `Request` input is cloned for every attempt and
  never consumed. The underlying `fetch` is `opts.fetch` or `globalThis.fetch`, read at every call.
- **Order.** dedupe → retry → limiter → timeout → fetch: every attempt takes a limiter slot and
  counts against the rate, and no slot is held during backoff.
- **Retry is on by default** (`retries: 2`, the backoff defaults of `retry`, `Retry-After`
  honoured); `retry: false` disables it. An attempt is retried when the method is in
  `retry.methods` (default the RFC 9110 idempotent methods `GET`, `HEAD`, `OPTIONS`, `TRACE`,
  `PUT`, `DELETE`) and the status is in `retry.statuses` (default those of `retryOn.status()`)
  or the error matches `retryOn.network()`. Internally a retryable response is thrown, so
  `retry`'s default `retryAfter` reads its headers. A user `shouldRetry` replaces the predicate.
- **Bodies.** Re-readable bodies are sent again; a `Request` input is cloned (teed in memory); an
  `init.body` that is a `ReadableStream` makes the call a single attempt.
- **Settling.** Like `fetch`, a response that is not retried resolves the call whatever its
  status. When retries run out on a retryable status, the call resolves with the last response.
  When they run out on an error, it rejects with `RetryError`. Other errors reject as they are;
  aborts reject with `AbortError`, `retry.totalTimeout` with `TimeoutError`. No `HttpError` class.
- **Discarded responses** have their body cancelled before the pause, so they do not hold a
  connection.
- **`timeout`** is per attempt, until the headers arrive (`TimeoutError`, retried as a network
  failure). The body is not covered; `retry.totalTimeout` bounds the whole call.
- **Signals.** `init.signal` aborts any wait and the attempt; `fetch` gets
  `anySignal(init.signal, attempt signal)`. After the call resolved, nothing of ours aborts the
  response, but the caller's signal still aborts its body. With native `AbortSignal.any` nothing
  stays attached; with the fallback (browsers older than Chrome 116, Safari 17.4, Firefox 124) the
  combined signal keeps one listener on the caller's signal until that signal aborts or is
  collected, because removing it would make the body impossible to abort. This is the only place
  the library leaves a listener behind on purpose.
- **Limiter.** `limiter` is a `Runner` (anything with `run(fn, { signal })`: a `Limiter`,
  `keyed.get(key)`, `distributed.get(key)`) or a function of `{ method, url, headers }` that
  returns one or `undefined`.
- **Dedupe** is off by default. `dedupe: true | { key }` joins concurrent `GET`/`HEAD` calls
  without a body; the default key is the method, the URL and every request header (sorted), so
  callers with different credentials never share a response. Each caller gets its own
  `response.clone()`; a caller's abort rejects only that caller, and the shared call aborts when
  all its callers have aborted. Nothing is cached after settling.
- **Events.** `onEvent` takes an observer (ADR 31) and emits `source: 'fetch'` operations with
  `http.request.method`, `server.address`, `server.port` and `http.response.status_code`. The full
  URL is never emitted (query strings carry secrets).

## Consequences

Drop-in: code that checks `res.ok` keeps working, and only network failures change type (a
`RetryError` whose `cause` is the original `TypeError`). `POST` is never retried unless the user
opts in. Stream uploads are never retried. Dedupe is safe by default but joins less than a
URL-only key would; users who know their headers can pass a looser `key`.
