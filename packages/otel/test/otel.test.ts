import { context, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api'
import type { PilotEvent } from 'promisepilot/observe'
import { afterAll, afterEach, describe, expect, expectTypeOf, it } from 'vitest'
import { otelObserver, type OtelObserver, type OtelObserverOptions } from '../src/index'
import { byName, idOf, ms, parentOf, setup } from './helpers'

const env = setup()
afterEach(() => env.reset())
afterAll(() => env.teardown())

const P = 'promisepilot.'

/** Drives an observer with hand-made events of operation `id`, `source` `retry`. */
const driver = (obs: OtelObserver, id: number, base: Record<string, string> = {}) => {
  const attributes = { [P + 'source']: 'retry', ...base }
  const emit = (type: PilotEvent['type'], time: number, extra = {}, error?: unknown) =>
    obs.onEvent({
      type,
      id,
      time,
      attributes: { ...attributes, ...extra },
      ...(error === undefined ? {} : { error }),
    })
  return { attributes, emit }
}

describe('otelObserver: operation spans', () => {
  it('starts an INTERNAL span at the start time, named by promisepilot.name, and ends it at finish', () => {
    const obs = otelObserver({ tracer: env.tracer })
    const t = Date.now()
    const { emit } = driver(obs, 1, { [P + 'name']: 'users' })
    emit('start', t, { [P + 'breaker.state']: 'closed' })
    expect(env.spans()).toEqual([])
    emit('finish', t + 40, {
      [P + 'attempts']: 0,
      [P + 'duration_ms']: 40,
      [P + 'outcome']: 'success',
    })
    const [span] = env.spans()
    expect(span!.name).toBe('users')
    expect(span!.kind).toBe(SpanKind.INTERNAL)
    expect(ms(span!.startTime)).toBe(t)
    expect(ms(span!.endTime)).toBe(t + 40)
    expect(span!.attributes).toEqual({
      [P + 'source']: 'retry',
      [P + 'name']: 'users',
      [P + 'breaker.state']: 'closed',
      [P + 'attempts']: 0,
      [P + 'duration_ms']: 40,
      [P + 'outcome']: 'success',
    })
    expect(span!.status.code).toBe(SpanStatusCode.UNSET)
    expect(span!.events).toEqual([])
    expect(parentOf(span!)).toBeUndefined()
  })

  it('names a span without promisepilot.name promisepilot.<source>', () => {
    const obs = otelObserver({ tracer: env.tracer })
    const { emit } = driver(obs, 2)
    emit('start', Date.now())
    emit('finish', Date.now(), { [P + 'outcome']: 'success' })
    expect(env.spans()[0]!.name).toBe('promisepilot.retry')
  })

  it('parents the operation span on the context active at start', () => {
    const obs = otelObserver({ tracer: env.tracer })
    const { emit } = driver(obs, 3)
    const parent = env.tracer.startSpan('parent')
    context.with(trace.setSpan(context.active(), parent), () => emit('start', Date.now()))
    // The active context at later events does not matter.
    emit('finish', Date.now(), { [P + 'outcome']: 'success' })
    parent.end()
    const [op, p] = env.spans()
    expect(parentOf(op!)).toBe(idOf(p!))
    expect(op!.spanContext().traceId).toBe(p!.spanContext().traceId)
  })

  it('adds a wait as a span event at the wait start time', () => {
    const obs = otelObserver({ tracer: env.tracer })
    const t = Date.now()
    const { emit } = driver(obs, 4)
    emit('start', t)
    emit('wait', t + 150, { [P + 'wait.kind']: 'backoff', [P + 'duration_ms']: 100 })
    emit('finish', t + 200, { [P + 'outcome']: 'success' })
    const [span] = env.spans()
    expect(span!.events).toHaveLength(1)
    const [event] = span!.events
    expect(event!.name).toBe('promisepilot.wait')
    expect(ms(event!.time)).toBe(t + 50)
    expect(event!.attributes).toEqual({
      [P + 'source']: 'retry',
      [P + 'wait.kind']: 'backoff',
      [P + 'duration_ms']: 100,
    })
  })

  it.each(['error', 'timeout', 'rejected'])(
    'sets status ERROR and records the exception on a %s finish',
    (outcome) => {
      const obs = otelObserver({ tracer: env.tracer })
      const t = Date.now()
      const { emit } = driver(obs, 5)
      const error = Object.assign(new Error('boom'), { name: 'SomeError' })
      emit('start', t)
      emit('finish', t + 5, { [P + 'outcome']: outcome, 'error.type': 'SomeError' }, error)
      const [span] = env.spans()
      expect(span!.status.code).toBe(SpanStatusCode.ERROR)
      expect(span!.events).toHaveLength(1)
      const [event] = span!.events
      expect(event!.name).toBe('exception')
      expect(ms(event!.time)).toBe(t + 5)
      expect(event!.attributes).toMatchObject({
        'exception.type': 'SomeError',
        'exception.message': 'boom',
      })
      expect(event!.attributes!['exception.stacktrace']).toContain('boom')
    },
  )

  it('leaves the status unset on an aborted finish', () => {
    const obs = otelObserver({ tracer: env.tracer })
    const { emit } = driver(obs, 6)
    emit('start', Date.now())
    const error = new DOMException('stop', 'AbortError')
    emit('finish', Date.now(), { [P + 'outcome']: 'aborted', 'error.type': 'AbortError' }, error)
    const [span] = env.spans()
    expect(span!.status.code).toBe(SpanStatusCode.UNSET)
    expect(span!.events).toEqual([])
    expect(span!.attributes['error.type']).toBe('AbortError')
  })

  it.each([
    ['a string', 'boom', { 'exception.type': '_OTHER', 'exception.message': 'boom' }],
    [
      'a thrown response',
      { status: 503 },
      { 'exception.type': '503', 'exception.message': '[object Object]' },
    ],
    ['undefined', undefined, { 'exception.type': '_OTHER', 'exception.message': 'undefined' }],
  ])('records %s that is not an Error by its error.type', (_, error, expected) => {
    const obs = otelObserver({ tracer: env.tracer })
    const { emit } = driver(obs, 7)
    emit('start', Date.now())
    const type = expected['exception.type']
    obs.onEvent({
      type: 'finish',
      id: 7,
      time: Date.now(),
      error,
      attributes: { [P + 'source']: 'retry', [P + 'outcome']: 'error', 'error.type': type },
    })
    const [span] = env.spans()
    expect(span!.status.code).toBe(SpanStatusCode.ERROR)
    expect(span!.events[0]!.attributes).toEqual(expected)
  })

  it('records an error with a code by its code, as the SDK does', () => {
    const obs = otelObserver({ tracer: env.tracer })
    const { emit } = driver(obs, 8)
    emit('start', Date.now())
    const error = Object.assign(new TypeError('fetch failed'), { code: 'ECONNRESET' })
    emit('finish', Date.now(), { [P + 'outcome']: 'error', 'error.type': 'TypeError' }, error)
    expect(env.spans()[0]!.events[0]!.attributes).toMatchObject({
      'exception.type': 'ECONNRESET',
      'exception.message': 'fetch failed',
    })
  })

  it('ignores events of unknown operations, and of operations already finished', () => {
    const obs = otelObserver({ tracer: env.tracer })
    const { emit } = driver(obs, 9)
    expect(() => {
      emit('wait', Date.now(), { [P + 'duration_ms']: 1 })
      emit('attempt', Date.now(), { [P + 'attempt']: 1, [P + 'outcome']: 'success' })
      emit('finish', Date.now(), { [P + 'outcome']: 'success' })
    }).not.toThrow()
    expect(env.spans()).toEqual([])
    emit('start', Date.now())
    emit('finish', Date.now(), { [P + 'outcome']: 'success' })
    emit('finish', Date.now(), { [P + 'outcome']: 'error' }, new Error('late'))
    emit('wait', Date.now(), { [P + 'duration_ms']: 1 })
    expect(env.spans()).toHaveLength(1)
    expect(env.spans()[0]!.events).toEqual([])
  })

  it('keeps operations apart by id', () => {
    const obs = otelObserver({ tracer: env.tracer })
    const a = driver(obs, 10, { [P + 'name']: 'a' })
    const b = driver(obs, 11, { [P + 'name']: 'b' })
    a.emit('start', Date.now())
    b.emit('start', Date.now())
    b.emit('finish', Date.now(), { [P + 'outcome']: 'success' })
    a.emit('finish', Date.now(), { [P + 'outcome']: 'success' })
    expect(env.spans().map((s) => s.name)).toEqual(['b', 'a'])
    expect(parentOf(env.spans()[0]!)).toBeUndefined()
  })
})

describe('otelObserver: attempt spans', () => {
  it('runs each attempt in a child span of the operation, ended by the attempt event', async () => {
    const obs = otelObserver({ tracer: env.tracer })
    const { attributes, emit } = driver(obs, 20, { [P + 'name']: 'users' })
    emit('start', Date.now() - 1)
    const info = { id: 20, attempt: 1, attributes: { ...attributes, [P + 'attempt']: 1 } }
    const before = Date.now()
    const value = obs.around(info, () => {
      // The attempt span is active inside `fn`, also after an await.
      const inner = env.tracer.startSpan('inner')
      inner.end()
      return Promise.resolve().then(() => {
        env.tracer.startActiveSpan('later', (s) => s.end())
        return 42
      })
    })
    expect(await value).toBe(42)
    const end = Date.now() + 5
    emit(
      'attempt',
      end,
      { [P + 'attempt']: 1, [P + 'duration_ms']: 5, [P + 'outcome']: 'error', 'error.type': 'X' },
      Object.assign(new Error('flaky'), { name: 'X' }),
    )
    emit('finish', end + 1, { [P + 'outcome']: 'success' })
    const spans = env.spans()
    const [attempt] = byName(spans, 'users attempt')
    const [op] = byName(spans, 'users')
    expect(attempt!.kind).toBe(SpanKind.INTERNAL)
    expect(parentOf(attempt!)).toBe(idOf(op!))
    expect(parentOf(byName(spans, 'inner')[0]!)).toBe(idOf(attempt!))
    expect(parentOf(byName(spans, 'later')[0]!)).toBe(idOf(attempt!))
    expect(ms(attempt!.startTime)).toBeGreaterThanOrEqual(before)
    expect(ms(attempt!.endTime)).toBe(end)
    expect(attempt!.attributes).toEqual({
      [P + 'source']: 'retry',
      [P + 'name']: 'users',
      [P + 'attempt']: 1,
      [P + 'duration_ms']: 5,
      [P + 'outcome']: 'error',
      'error.type': 'X',
    })
    expect(attempt!.status.code).toBe(SpanStatusCode.ERROR)
    expect(attempt!.events.map((e) => e.name)).toEqual(['exception'])
    // The operation itself succeeded.
    expect(op!.status.code).toBe(SpanStatusCode.UNSET)
  })

  it('keeps parallel attempts of one operation apart', () => {
    const obs = otelObserver({ tracer: env.tracer })
    const { attributes, emit } = driver(obs, 21)
    emit('start', Date.now())
    for (const attempt of [1, 2]) {
      obs.around(
        { id: 21, attempt, attributes: { ...attributes, [P + 'attempt']: attempt } },
        () => 0,
      )
    }
    const t = Date.now() + 1
    emit('attempt', t, { [P + 'attempt']: 2, [P + 'outcome']: 'success' })
    emit(
      'attempt',
      t + 1,
      { [P + 'attempt']: 1, [P + 'outcome']: 'aborted' },
      new DOMException('', 'AbortError'),
    )
    // An attempt event for an attempt that has no span is ignored.
    emit('attempt', t + 2, { [P + 'attempt']: 1, [P + 'outcome']: 'success' })
    emit('attempt', t + 2, { [P + 'attempt']: 3, [P + 'outcome']: 'success' })
    emit('finish', t + 3, { [P + 'outcome']: 'success' })
    const spans = env.spans()
    expect(spans.map((s) => [s.name, s.attributes[P + 'attempt'], s.status.code])).toEqual([
      ['promisepilot.retry attempt', 2, SpanStatusCode.UNSET],
      ['promisepilot.retry attempt', 1, SpanStatusCode.UNSET],
      ['promisepilot.retry', undefined, SpanStatusCode.UNSET],
    ])
    expect(spans[1]!.attributes[P + 'outcome']).toBe('aborted')
  })

  it('runs fn as it is for an unknown operation', () => {
    const obs = otelObserver({ tracer: env.tracer })
    const parent = env.tracer.startSpan('parent')
    const active = context.with(trace.setSpan(context.active(), parent), () =>
      obs.around({ id: 22, attempt: 1, attributes: {} }, () => trace.getActiveSpan()),
    )
    expect(active).toBe(parent)
    obs.onEvent({ type: 'attempt', id: 22, time: Date.now(), attributes: { [P + 'attempt']: 1 } })
    expect(env.spans()).toEqual([])
  })

  it('passes synchronous throws of fn through', () => {
    const obs = otelObserver({ tracer: env.tracer })
    driver(obs, 23).emit('start', Date.now())
    const error = new Error('sync')
    expect(() =>
      obs.around({ id: 23, attempt: 1, attributes: {} }, () => {
        throw error
      }),
    ).toThrow(error)
  })
})

describe('otelObserver: tracer', () => {
  it('uses the global tracer named tracerName, @promisepilot/otel by default', () => {
    const names: string[] = []
    const tracer = env.tracer
    const provider = {
      getTracer: (name: string) => {
        names.push(name)
        return tracer
      },
    }
    expect(trace.setGlobalTracerProvider(provider)).toBe(true)
    try {
      const run = (obs: OtelObserver, id: number) => {
        const { emit } = driver(obs, id)
        emit('start', Date.now())
        emit('finish', Date.now(), { [P + 'outcome']: 'success' })
      }
      run(otelObserver(), 30)
      run(otelObserver({ tracerName: 'mine' }), 31)
      expect(names).toEqual(['@promisepilot/otel', 'mine'])
      expect(env.spans()).toHaveLength(2)
    } finally {
      trace.disable()
    }
  })

  it('works with no SDK registered: no throw, nothing recorded', async () => {
    trace.disable()
    const obs = otelObserver()
    const { attributes, emit } = driver(obs, 32)
    emit('start', Date.now())
    const value = await obs.around(
      { id: 32, attempt: 1, attributes: { ...attributes, [P + 'attempt']: 1 } },
      async () => {
        // A no-op span still carries the context.
        expect(trace.getActiveSpan()?.isRecording()).toBe(false)
        return 'ok'
      },
    )
    expect(value).toBe('ok')
    emit('wait', Date.now(), { [P + 'duration_ms']: 1 })
    emit('attempt', Date.now(), { [P + 'attempt']: 1, [P + 'outcome']: 'error' }, new Error('x'))
    emit('finish', Date.now(), { [P + 'outcome']: 'error' }, new Error('x'))
    expect(env.spans()).toEqual([])
  })

  it('has typed options and result', () => {
    expectTypeOf(otelObserver).parameter(0).toEqualTypeOf<OtelObserverOptions | undefined>()
    expectTypeOf(otelObserver()).toEqualTypeOf<OtelObserver>()
  })
})
