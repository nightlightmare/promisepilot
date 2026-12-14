# @promisepilot/otel

OpenTelemetry spans for [promisepilot](https://github.com/nightlightmare/promisepilot#readme): one
span per operation (a retried call, a limited task, a `createFetch` request), one child span per
attempt, and waits as span events.

- One function, `otelObserver()`, ≤ 0.6 kB min+gzip. No runtime dependencies.
- Peers: `@opentelemetry/api` `^1.9.0` and `promisepilot` `>=0.2.0 <1`.
- With no SDK registered, the API's tracer is a no-op: nothing is recorded and nothing is kept.

```sh
npm i @promisepilot/otel @opentelemetry/api promisepilot
```

## Setup with the Node SDK

```ts
// instrumentation.ts: load it first (`node --import ./instrumentation.js app.js`).
import { NodeSDK } from '@opentelemetry/sdk-node'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node'

new NodeSDK({
  traceExporter: new OTLPTraceExporter(),
  instrumentations: [getNodeAutoInstrumentations()],
}).start()
```

```ts
// app.ts
import { createLimiter, retryOn } from 'promisepilot'
import { createFetch } from 'promisepilot/fetch'
import { observeLimiter, observeRetry } from 'promisepilot/observe'
import { otelObserver } from '@promisepilot/otel'

const otel = otelObserver() // the global tracer '@promisepilot/otel'

const fetch = createFetch({ onEvent: otel, name: 'github' })
const retry = observeRetry(otel, { name: 'users' })
const db = observeLimiter(createLimiter({ concurrency: 4 }), otel, { name: 'db' })

await retry(({ signal }) => api.getUser(id, { signal }), { shouldRetry: retryOn.status() })
```

`otelObserver({ tracer?, tracerName? })`:

| Option       | Default                                                                  |
| ------------ | ------------------------------------------------------------------------ |
| `tracer`     | `trace.getTracer(tracerName)` from the global provider, read once        |
| `tracerName` | `'@promisepilot/otel'`, the name of that global tracer (ignored with `tracer`) |

One observer can serve any number of primitives; operation ids are unique per process.

## What the spans look like

A `GET` through `createFetch` (inside a request handler) whose first attempt got a 503:

```
GET /users/:id                         (your server span)
└─ github                              INTERNAL  promisepilot.outcome=success attempts=2
   ├─ github attempt                   ERROR     attempt=1 error.type=503 http.response.status_code=503
   │  └─ GET                           CLIENT    (from the fetch/undici instrumentation)
   ├─ ● promisepilot.wait              event     wait.kind=backoff duration_ms=143
   └─ github attempt                   unset     attempt=2 http.response.status_code=200
      └─ GET                           CLIENT
```

- **Operation span**: kind `INTERNAL`, named by `promisepilot.name` (the observer's `name` option)
  or `promisepilot.<source>` (`promisepilot.retry`, `promisepilot.fetch`, ...). It starts at the
  `start` event's time with its attributes, as a child of the context active at the call, and ends
  at `finish` with the `finish` attributes.
- **Attempt spans**: `<operation span name> attempt`, kind `INTERNAL`, children of the operation
  span, started when the attempt starts and ended at its `attempt` event with that event's
  attributes.
- **Waits**: a span event `promisepilot.wait` on the operation span, at the time the wait began,
  with `promisepilot.wait.kind` and `promisepilot.duration_ms`.
- **Status**: outcomes `error`, `timeout` and `rejected` set status `ERROR` and record the error as an
  `exception` event; `aborted` (a cancelled call, a losing hedge) leaves the status unset, and so does
  `success`. A thrown value that is not an `Error` (a `Response`, a string) is recorded with its
  `error.type` as `exception.type`.
- **Times** are the events' `time` (epoch ms by default). With a custom `clock` in the observer's
  options, keep it on epoch ms: attempt spans start at `Date.now()`.

## Attributes

Every span and span event carries the event's attributes, flat and ready for queries:

| Attribute                    | On                                | Value                                                         |
| ---------------------------- | --------------------------------- | ------------------------------------------------------------- |
| `promisepilot.source`        | every span and wait               | `retry`, `hedge`, `limiter`, `keyed_limiter`, `breaker`, `fetch` |
| `promisepilot.name`          | every span and wait               | the observer's `name` option, if given                        |
| `promisepilot.key`           | every span and wait (keyed)       | `keyAttribute(key)`, only if you give one                     |
| `promisepilot.breaker.state` | operation (breaker)               | the breaker's state at the call                               |
| `promisepilot.attempt`       | attempt span                      | 1-based attempt number                                        |
| `promisepilot.attempts`      | operation span                    | attempts started                                              |
| `promisepilot.wait.kind`     | wait event                        | `queue` or `backoff`                                          |
| `promisepilot.duration_ms`   | spans and wait events             | measured duration                                             |
| `promisepilot.outcome`       | spans                             | `success`, `error`, `aborted`, `timeout` or `rejected`        |
| `error.type`                 | failed spans                      | the error's `name`, or a thrown `Response`'s status (`'503'`) |
| `http.request.method`        | operation (fetch)                 | upper-case method                                             |
| `server.address`             | operation (fetch)                 | host name (never the full URL)                                |
| `server.port`                | operation (fetch)                 | port                                                          |
| `http.response.status_code`  | spans (fetch)                     | status of the response, when one arrived                      |

## Attempt nesting via `around`

`otelObserver()` returns `{ onEvent, around }`. The observers call `around(info, fn)` for every
attempt; it starts the attempt span and runs `fn` with
`context.with(trace.setSpan(operationContext, attemptSpan), fn)`, so anything that reads the active
context inside the attempt (HTTP and database instrumentations, your own
`tracer.startActiveSpan(...)`) creates its spans under the attempt span. With an async context
manager (the Node SDK registers one) this holds across `await`.

```ts
await retry(async () => {
  // A child of the current attempt span.
  return tracer.startActiveSpan('parse', (span) => {
    try {
      return parse(data)
    } finally {
      span.end()
    }
  })
})
```

## Memory

Open spans are kept in a map by operation id and removed at `finish`, which every operation emits
exactly once; attempt spans are removed at their `attempt` event. Events for an unknown id are
ignored. A test runs 100 000 operations and checks the heap returns to its baseline.

## License

MIT
