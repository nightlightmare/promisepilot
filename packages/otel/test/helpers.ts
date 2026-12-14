import { context, type HrTime, type Tracer } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
  type ReadableSpan,
} from '@opentelemetry/sdk-trace-base'

export interface Env {
  tracer: Tracer
  /** Spans ended so far, in the order they ended. */
  spans(): ReadableSpan[]
  reset(): void
  teardown(): void
}

/** A tracer that exports to memory, and an async context manager registered globally. */
export const setup = (): Env => {
  const exporter = new InMemorySpanExporter()
  const provider = new BasicTracerProvider({
    spanProcessors: [new SimpleSpanProcessor(exporter)],
  })
  const manager = new AsyncLocalStorageContextManager().enable()
  context.setGlobalContextManager(manager)
  return {
    tracer: provider.getTracer('test'),
    spans: () => exporter.getFinishedSpans(),
    reset: () => exporter.reset(),
    teardown: () => {
      context.disable()
      manager.disable()
    },
  }
}

export const ms = ([s, ns]: HrTime): number => s * 1e3 + ns / 1e6

export const byName = (spans: ReadableSpan[], name: string): ReadableSpan[] =>
  spans.filter((s) => s.name == name)

/** The span's parent span id, or undefined for a root. */
export const parentOf = (span: ReadableSpan): string | undefined => span.parentSpanContext?.spanId

export const idOf = (span: ReadableSpan): string => span.spanContext().spanId
