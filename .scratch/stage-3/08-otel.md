# Stage 3: @promisepilot/otel (otelObserver)

Stage 3 (`docs/spec.md` §8 and §10 "OpenTelemetry", `docs/design/stage-3.md` Q59–Q63, ADR 31).

## What to build

- New package `packages/otel` (`@promisepilot/otel`, `0.1.0`): ESM + CJS with types,
  `sideEffects: false`, `engines.node >= 20`, `publishConfig: { access: "public", provenance:
  true }`, peers `@opentelemetry/api: "^1.9.0"` and `promisepilot: ">=0.N.0 <1"` (N = the core
  minor that shipped slice 04), no runtime dependencies; own README, CHANGELOG, LICENSE copy,
  `size-limit`, smoke script.
- `otelObserver({ tracer?, tracerName? })` returning an `Observer` (`onEvent` + `around`):
  - `start`: a span, kind `INTERNAL`, named `promisepilot.name` or `promisepilot.<source>`,
    parented on `context.active()`, `startTime` = event time, the event's attributes;
  - `around`: a child span per attempt, started now in the operation span's context, and `fn`
    run with `context.with(trace.setSpan(...))`;
  - `attempt`: sets the attempt span's attributes, status and exception, ends it at the event time;
  - `wait`: `addEvent('promisepilot.wait', attributes, time - duration)` on the operation span;
  - `finish`: attributes; `error`, `timeout`, `rejected` → status `ERROR` + `recordException`;
    `aborted` → status unset; `end(time)`; removed from the open-span map.
  - Events for unknown ids are ignored.

## Acceptance criteria

- [ ] Tests with `@opentelemetry/sdk-trace-base` (in-memory exporter) and
      `@opentelemetry/context-async-hooks`: span names, parents, kinds, timestamps, attributes,
      status per outcome, recorded exceptions, wait span events; an inner span created inside an
      attempt (`tracer.startActiveSpan` in `fn`) is a child of the attempt span; observed
      `createFetch`, `retry`, `hedge`, limiter and breaker end to end.
- [ ] Memory test: 100 000 operations leave the open-span map empty and the heap within ±5 %.
- [ ] Works with no SDK registered (no-op tracer): no throw, no state kept.
- [ ] 100% coverage.
- [ ] `size-limit`: ≤ 0.6 kB min+gzip with `@opentelemetry/api` and `promisepilot` external.
- [ ] publint/attw on the packed tarball; no `workspace:` in the packed manifest; dist smoke on
      Node 20, Bun and Deno.
- [ ] README (setup with the Node SDK, what spans and events look like, attribute table, attempt
      nesting via `around`); the core README's "Observability" section links to it; changeset for
      `@promisepilot/otel` (minor → 0.1.0).
- [ ] First publish. Needs: maintainer — slice 03 steps for `@promisepilot/otel` after merge.

## Dependencies

Depends on 02 and 04. Publishing depends on 03. Independent of 05–07 and 09 (06 only for the
end-to-end fetch test, which may be added when both have landed).
