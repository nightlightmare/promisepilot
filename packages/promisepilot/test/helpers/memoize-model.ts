/**
 * Reference model of `memoizeAsync` (ADR 39) for the model-based property test: a plain,
 * synchronous simulation without promises, written for clarity rather than size. The test drives
 * it with the same events, in the same order, as the real memoized function on a manual clock,
 * and compares what both report.
 */

export interface ModelOptions {
  ttl: number
  staleWhileRevalidate: number
  maxKeys: number
}

export interface ModelCall {
  /** Index of this call of `fn`, in call order. */
  id: number
  key: number
  /** Callers waiting with a signal (they may leave). */
  waiters: Set<number>
  /** A caller without a signal waits: it never leaves. */
  stuck: boolean
  refresh: boolean
  /** Still the key's call: not cancelled, deleted or settled. */
  attached: boolean
  settled: boolean
}

interface ModelEntry {
  value?: string
  /** When the value's call settled. */
  at?: number
  call?: ModelCall | undefined
}

/** What the model and the harness log: compared as sorted lists. */
export type LogLine = string

export class MemoizeModel {
  readonly log: LogLine[] = []
  /** Insertion order is recency. */
  private readonly entries = new Map<number, ModelEntry>()
  private readonly life: number
  private sweepAt = -Infinity
  /** The call each pending caller waits on. */
  private readonly pending = new Map<number, ModelCall>()
  readonly calls: ModelCall[] = []

  constructor(
    private readonly opts: ModelOptions,
    /** Called when the model calls `fn`: the harness schedules the call's outcome. */
    private readonly onCall: (call: ModelCall, now: number) => void,
  ) {
    this.life = opts.ttl + opts.staleWhileRevalidate
  }

  private sweep(now: number): void {
    for (const [k, e] of this.entries) {
      if (!e.call && !(now - e.at! < this.life)) this.entries.delete(k)
    }
  }

  private start(key: number, e: ModelEntry, refresh: boolean, now: number): void {
    const call: ModelCall = {
      id: this.calls.length,
      key,
      waiters: new Set(),
      stuck: false,
      refresh,
      attached: true,
      settled: false,
    }
    this.calls.push(call)
    e.call = call
    this.log.push(`${now} fn ${call.id} key ${key}`)
    this.onCall(call, now)
  }

  private settleCaller(caller: number, now: number, outcome: string): void {
    this.log.push(`${now} caller ${caller} ${outcome}`)
  }

  /** A call of the memoized function; `aborted` when its signal is already aborted. */
  call(caller: number, key: number, signal: 'none' | 'live' | 'aborted', now: number): void {
    if (signal == 'aborted') return this.settleCaller(caller, now, 'AbortError')
    if (now > this.sweepAt) {
      this.sweepAt = now + this.life
      this.sweep(now)
    }
    const e = this.entries.get(key) ?? {}
    this.entries.delete(key)
    this.entries.set(key, e)
    const age = now - (e.at ?? NaN)
    if (age < this.life) {
      if (age >= this.opts.ttl && !e.call) this.start(key, e, true, now)
      return this.settleCaller(caller, now, `value ${e.value}`)
    }
    if (!e.call) this.start(key, e, false, now)
    const call = e.call!
    this.pending.set(caller, call)
    if (signal == 'live') call.waiters.add(caller)
    else call.stuck = true
  }

  /** The caller's signal aborts (it may not be waiting any more). */
  abort(caller: number, now: number): void {
    const call = this.pending.get(caller)
    if (!call || !call.waiters.has(caller)) return
    this.pending.delete(caller)
    call.waiters.delete(caller)
    this.settleCaller(caller, now, 'AbortError')
    if (!call.waiters.size && !call.stuck && !(call.refresh && call.attached)) {
      if (call.attached) this.detach(call, true)
      this.cancel(call, now)
    }
  }

  private cancel(call: ModelCall, now: number): void {
    this.log.push(`${now} abort fn ${call.id}`)
  }

  private detach(call: ModelCall, drop: boolean): void {
    call.attached = false
    const e = this.entries.get(call.key)!
    e.call = undefined
    if (drop) this.entries.delete(call.key)
  }

  /** The call of `fn` settles with a value or an error. */
  settle(call: ModelCall, ok: boolean, now: number): void {
    call.settled = true
    const outcome = ok ? `value v${call.id}` : `error e${call.id}`
    for (const [caller, c] of this.pending) {
      if (c == call) {
        this.pending.delete(caller)
        this.settleCaller(caller, now, outcome)
      }
    }
    if (!call.attached) return
    const e = this.entries.get(call.key)!
    if (ok) {
      e.value = `v${call.id}`
      e.at = now
    }
    // Kept (as the most recently used) with a value; released without one.
    this.detach(call, true)
    if (e.at === undefined) return
    this.entries.set(call.key, e)
    // Over maxKeys settled entries: drop them, least recently used first.
    for (const [k, x] of this.entries) {
      if (this.settledCount() <= this.opts.maxKeys) break
      if (!x.call) this.entries.delete(k)
    }
  }

  delete(key: number, now: number): void {
    const e = this.entries.get(key)
    if (!e) return
    const call = e.call
    if (call) {
      this.detach(call, false)
      if (!call.waiters.size && !call.stuck) this.cancel(call, now)
    }
    this.entries.delete(key)
  }

  clear(now: number): void {
    for (const key of [...this.entries.keys()]) this.delete(key, now)
  }

  status(key: number, now: number): string {
    const e = this.entries.get(key)
    const age = now - (e?.at ?? NaN)
    return age < this.opts.ttl
      ? 'fresh'
      : age < this.life
        ? 'stale'
        : e?.call
          ? 'pending'
          : 'undefined'
  }

  size(now: number): number {
    this.sweep(now)
    return this.entries.size
  }

  /** Entries without a call in flight. */
  settledCount(): number {
    let n = 0
    for (const e of this.entries.values()) if (!e.call) n++
    return n
  }
}
