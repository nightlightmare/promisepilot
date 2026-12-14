// Runtime smoke test against the built `dist` (and the built core), without a test framework.
// Runs on every supported runtime (Node 20+, Bun, Deno): `node scripts/smoke.mjs`.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { context, SpanStatusCode, trace } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from '@opentelemetry/sdk-trace-base'
import { observeRetry } from 'promisepilot/observe'

const require = createRequire(import.meta.url)
const exporter = new InMemorySpanExporter()
const tracer = new BasicTracerProvider({
  spanProcessors: [new SimpleSpanProcessor(exporter)],
}).getTracer('smoke')
context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())

const id = (s) => s.spanContext().spanId

const check = async ({ otelObserver }) => {
  exporter.reset()
  const retry = observeRetry(otelObserver({ tracer }), { name: 'smoke' })
  const value = await retry(
    async ({ attempt }) => {
      tracer.startActiveSpan('inner', (s) => s.end())
      if (attempt < 2) throw new Error('flaky')
      return 'ok'
    },
    { minDelay: 20, jitter: 'none' }, // longer than a Date.now() tick, so the wait is reported
  )
  assert.equal(value, 'ok')
  const spans = exporter.getFinishedSpans()
  const named = (name) => spans.filter((s) => s.name == name)
  const [op] = named('smoke')
  const attempts = named('smoke attempt')
  assert.equal(attempts.length, 2)
  assert.deepEqual(
    attempts.map((s) => s.status.code),
    [SpanStatusCode.ERROR, SpanStatusCode.UNSET],
  )
  assert.ok(attempts.every((s) => s.parentSpanContext?.spanId == id(op)))
  assert.deepEqual(
    named('inner').map((s) => s.parentSpanContext?.spanId),
    attempts.map(id),
  )
  assert.deepEqual(
    op.events.map((e) => e.name),
    ['promisepilot.wait'],
  )
  assert.equal(op.attributes['promisepilot.outcome'], 'success')
  // No SDK registered: the global tracer is a no-op, and nothing throws.
  trace.disable()
  assert.equal(await observeRetry(otelObserver())(async () => 1), 1)
}

await check(await import(new URL('../dist/index.js', import.meta.url).href))
await check(require('../dist/index.cjs'))
console.log('smoke ok: @promisepilot/otel (esm, cjs)')
