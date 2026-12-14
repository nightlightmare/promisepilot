import { context, trace, type Context, type Span, type Tracer } from '@opentelemetry/api'
import type { AttemptInfo, OnEvent, PilotAttributes, PilotEvent } from 'promisepilot/observe'

export interface OtelObserverOptions {
  /** Tracer of the spans. Default: `trace.getTracer(tracerName)` from the global provider. */
  tracer?: Tracer
  /** Name of the global tracer when `tracer` is not given. Default `'@promisepilot/otel'`. */
  tracerName?: string
}

/** An `Observer` of `promisepilot/observe` (and `createFetch`) that records spans. */
export interface OtelObserver {
  onEvent: OnEvent
  around<T>(info: AttemptInfo, fn: () => T): T
}

const P = 'promisepilot.'

/** `promisepilot.name`, else `promisepilot.<source>`. */
const spanName = (a: PilotAttributes): string => `${a[P + 'name'] ?? P + a[P + 'source']}`

/** Sets the attributes of an `attempt` or `finish` event and its outcome on `span`, and ends it. */
const close = (span: Span, { time, error, attributes: a }: PilotEvent): void => {
  span.setAttributes(a)
  const outcome = a[P + 'outcome']
  // `error`, `timeout` and `rejected` are errors; `aborted` leaves the status unset.
  if (outcome != 'success' && outcome != 'aborted') {
    // SpanStatusCode.ERROR, inlined: the enum is not worth an import.
    span.setStatus({ code: 2 })
    const o = Object(error) as { name?: unknown; message?: unknown }
    // The SDK records only values with a name, code or message; name others by `error.type`.
    span.recordException(
      o.name || o.message ? (error as Error) : { name: `${a['error.type']}`, message: `${error}` },
      time,
    )
  }
  span.end(time)
}

/**
 * An observer that turns events into OpenTelemetry spans: one `INTERNAL` span per operation
 * (parented on the context active at `start`), one child span per attempt (the attempt runs in its
 * context, so spans created inside nest under it), and `promisepilot.wait` span events.
 */
export const otelObserver = ({
  tracer,
  tracerName = '@promisepilot/otel',
}: OtelObserverOptions = {}): OtelObserver => {
  const t = tracer ?? trace.getTracer(tracerName)
  // Open operations: id → the context with the operation's span. Dropped at `finish`.
  const ops = new Map<number, Context>()
  // Open attempts: `${id} ${attempt}` → span. Dropped at their `attempt` event, which the observers
  // emit before `finish` for every attempt that started.
  const attempts = new Map<string, Span>()
  return {
    onEvent(e) {
      const { type, id, time, attributes: a } = e
      const ctx = ops.get(id)
      if (type == 'start') {
        const active = context.active()
        const span = t.startSpan(spanName(a), { attributes: a, startTime: time }, active)
        ops.set(id, trace.setSpan(active, span))
      } else if (ctx) {
        const span = trace.getSpan(ctx)!
        if (type == 'wait') {
          span.addEvent(P + 'wait', a, time - (a[P + 'duration_ms'] as number))
        } else if (type == 'finish') {
          ops.delete(id)
          close(span, e)
        } else {
          const key = `${id} ${a[P + 'attempt']}`
          const attempt = attempts.get(key)
          if (attempt) {
            attempts.delete(key)
            close(attempt, e)
          }
        }
      }
    },
    around({ id, attempt, attributes }, fn) {
      const ctx = ops.get(id)
      if (!ctx) return fn()
      // `Date.now()`, the observers' default clock, so the attempt event's time ends it consistently.
      const span = t.startSpan(
        spanName(attributes) + ' attempt',
        { attributes, startTime: Date.now() },
        ctx,
      )
      attempts.set(`${id} ${attempt}`, span)
      return context.with(trace.setSpan(ctx, span), fn)
    },
  }
}
