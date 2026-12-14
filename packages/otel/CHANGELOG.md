# @promisepilot/otel

## 0.1.0

### Minor Changes

- da0fbe5: First release of `@promisepilot/otel` (stage 3): `otelObserver({ tracer, tracerName })`, an observer
  for `promisepilot/observe` and `createFetch` that records OpenTelemetry spans.
  
  - One `INTERNAL` span per operation, named by `promisepilot.name` or `promisepilot.<source>`, a child
    of the context active at the call, with the events' attributes and times.
  - One child span per attempt, started in `around`: the attempt runs in its context, so HTTP client
    spans and your own `startActiveSpan` calls nest under it.
  - Waits (`queue`, `backoff`) are `promisepilot.wait` span events at the wait's start time.
  - Outcomes `error`, `timeout` and `rejected` set status `ERROR` and record the exception; `aborted`
    leaves the status unset.
  - Open spans are dropped at `finish`; events for unknown operations are ignored. With no SDK
    registered nothing is recorded.
  - Peers `@opentelemetry/api` `^1.9.0` and `promisepilot` `>=0.2.0 <1`; no runtime dependencies.
