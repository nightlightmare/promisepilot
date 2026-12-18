// The behaviour columns of the comparison (ADR 42), the same scenarios for every library, driven
// through the adapters of libraries.mjs. Real timers: a wait lasts WAIT ms and the abort comes
// ABORT_AT ms in, so a pass or a fail is decided by an order of events ten times wider than the
// abort delay, not by a measured duration.

export const WAIT = 500
export const ABORT_AT = 50
export const OPERATIONS = 10_000

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** A flag that turns true WAIT ms from now: the moment the blocking wait ends. */
const deadline = () => {
  const flag = { passed: false }
  setTimeout(() => (flag.passed = true), WAIT)
  return flag
}

/** Observes a promise at once (no unhandled rejection) and records how and when it settled. */
const watch = (promise, flag) => {
  const state = { settled: false, rejected: false, early: false }
  promise.then(
    () => Object.assign(state, { settled: true }),
    () => Object.assign(state, { settled: true, rejected: true, early: !flag.passed }),
  )
  return state
}

/** Lets the scenario finish: everything it started has settled WAIT ms after the deadline. */
const settle = () => sleep(2 * WAIT + ABORT_AT)

/**
 * Abort while waiting: a task waits (behind a running task at concurrency 1, for a rate-limit
 * window, in a retry backoff or a debounce wait) and is aborted ABORT_AT ms in. It passes when the
 * aborted call rejects before the wait ends, its task never runs (for retry: no second attempt),
 * and the next task still runs.
 */
export async function abortWhileWaiting(lib) {
  const { kind, create } = lib.waiting
  if (kind === 'shared') return abortSharedCall(create)
  const controller = new AbortController()
  const call = create(WAIT, controller.signal)
  const flag = deadline()
  const ran = { target: false, next: false }
  let target, next

  if (kind === 'retry') {
    let attempts = 0
    target = watch(
      call(async () => {
        attempts++
        if (attempts === 1) throw new Error('first attempt fails')
        ran.target = true
      }, controller.signal),
      flag,
    )
    await sleep(ABORT_AT)
    controller.abort()
    // The next task: a new call (with its own signal) once the first is aborted.
    next = watch(
      call(async () => (ran.next = true), new AbortController().signal),
      flag,
    )
  } else if (kind === 'debounce') {
    target = watch(
      call(async () => (ran.target = true), controller.signal),
      flag,
    )
    await sleep(ABORT_AT)
    controller.abort()
    next = watch(
      call(async () => (ran.next = true)),
      flag,
    )
  } else {
    // 'queue' and 'rate': the first task holds the slot (or uses the window) for WAIT ms.
    watch(
      call(() => sleep(WAIT)),
      flag,
    )
    target = watch(
      call(async () => (ran.target = true), controller.signal),
      flag,
    )
    next = watch(
      call(async () => (ran.next = true)),
      flag,
    )
    await sleep(ABORT_AT)
    controller.abort()
  }

  await settle()
  const result = {
    rejectsEarly: target.rejected && target.early,
    skipped: !ran.target,
    nextRuns: next.settled && !next.rejected && ran.next,
  }
  return { ...result, pass: result.rejectsEarly && result.skipped && result.nextRuns }
}

/**
 * A call of WAIT ms that rejects when its signal aborts; `log` records how many calls started
 * and whether a signal aborted.
 */
const slowCall = (log, value) => (signal) =>
  new Promise((resolve, reject) => {
    log.calls++
    const timer = setTimeout(() => resolve(value), WAIT)
    signal?.addEventListener('abort', () => {
      log.cancelled = true
      clearTimeout(timer)
      reject(signal.reason)
    })
  })

/**
 * Abort while waiting, memoize: two callers share one call of WAIT ms, and the first caller's
 * signal aborts ABORT_AT ms in. It passes when that caller rejects before the call ends, the call
 * goes on (one call, its signal not aborted) and the other caller gets the value.
 */
async function abortSharedCall(create) {
  const log = { calls: 0, cancelled: false }
  const call = create(slowCall(log, 'value'))
  const controller = new AbortController()
  const flag = deadline()
  const target = watch(call(controller.signal), flag)
  let value
  const other = watch(
    call().then((v) => (value = v)),
    flag,
  )
  await sleep(ABORT_AT)
  controller.abort()
  await settle()
  const result = {
    rejectsEarly: target.rejected && target.early,
    callGoesOn: log.calls === 1 && !log.cancelled,
    otherGetsValue: other.settled && !other.rejected && value === 'value',
  }
  return { ...result, pass: result.rejectsEarly && result.callGoesOn && result.otherGetsValue }
}

/**
 * Listeners left (spec §6.3): counts `addEventListener('abort')` minus
 * `removeEventListener('abort')` on one long-lived signal across OPERATIONS operations.
 */
export async function listenersLeft(lib) {
  const signal = new AbortController().signal
  const proto = AbortSignal.prototype
  const own = {
    add: Object.getOwnPropertyDescriptor(proto, 'addEventListener'),
    remove: Object.getOwnPropertyDescriptor(proto, 'removeEventListener'),
  }
  const { addEventListener, removeEventListener } = EventTarget.prototype
  const counts = { added: 0, removed: 0 }
  proto.addEventListener = function (type, ...rest) {
    if (this === signal && type === 'abort') counts.added++
    return addEventListener.call(this, type, ...rest)
  }
  proto.removeEventListener = function (type, ...rest) {
    if (this === signal && type === 'abort') counts.removed++
    return removeEventListener.call(this, type, ...rest)
  }
  try {
    await lib.listeners(signal, OPERATIONS)
  } finally {
    for (const [key, name] of [
      ['add', 'addEventListener'],
      ['remove', 'removeEventListener'],
    ]) {
      if (own[key]) Object.defineProperty(proto, name, own[key])
      else delete proto[name]
    }
  }
  return { ...counts, left: counts.added - counts.removed }
}

/**
 * Composition: retry around a limited call. One outer abort must stop each of: the backoff
 * between attempts (no second attempt, rejects before the backoff ends), the attempt queued
 * behind a running task (it never runs, rejects before the slot frees) and the running attempt
 * (its signal aborts, rejects before it would have ended).
 */
export async function composition(lib) {
  if (lib.composition.kind === 'latest') return latestComposition(lib)
  const parts = await Promise.all([backoff(lib), queued(lib), running(lib)])
  const [stopsBackoff, stopsQueued, stopsRunning] = parts
  return { stopsBackoff, stopsQueued, stopsRunning, passed: parts.filter(Boolean).length }
}

async function backoff(lib) {
  const { outer } = lib.composition.create(WAIT)
  const controller = new AbortController()
  const flag = deadline()
  let attempts = 0
  const state = watch(
    outer(async () => {
      attempts++
      if (attempts === 1) throw new Error('first attempt fails')
    }, controller.signal),
    flag,
  )
  await sleep(ABORT_AT)
  controller.abort()
  await settle()
  return state.rejected && state.early && attempts === 1
}

async function queued(lib) {
  const { outer, occupy } = lib.composition.create(WAIT)
  const controller = new AbortController()
  const flag = deadline()
  let ran = false
  occupy(() => sleep(WAIT))
  const state = watch(
    outer(async () => {
      ran = true
    }, controller.signal),
    flag,
  )
  await sleep(ABORT_AT)
  controller.abort()
  await settle()
  return state.rejected && state.early && !ran
}

async function running(lib) {
  const { outer } = lib.composition.create(WAIT)
  const controller = new AbortController()
  const flag = deadline()
  let stopped = false
  const state = watch(
    outer(
      (signal) =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, WAIT)
          signal?.addEventListener('abort', () => {
            stopped = true
            clearTimeout(timer)
            reject(signal.reason)
          })
        }),
      controller.signal,
    ),
    flag,
  )
  await sleep(ABORT_AT)
  controller.abort()
  await settle()
  return state.rejected && state.early && stopped
}

/**
 * Composition, memoize: `latest` around the memoized function. `latest('a')` waits for key `a`
 * together with a direct caller (no signal); ABORT_AT ms in, `latest('b')` replaces it; another
 * ABORT_AT ms later, `latest('c')` replaces that. Older caller: `latest('a')` rejects before its
 * call ends. Shared call: `a`'s call is not cancelled and the direct caller gets its value.
 * Unshared call: nobody else waits for `b`, so its call's signal aborts.
 */
async function latestComposition(lib) {
  const logs = { a: { calls: 0 }, b: { calls: 0 }, c: { calls: 0 } }
  const { latest, direct } = lib.composition.create((key, signal) =>
    slowCall(logs[key], key)(signal),
  )
  const flag = deadline()
  const older = watch(latest('a'), flag)
  let value
  const other = watch(
    direct('a').then((v) => (value = v)),
    flag,
  )
  await sleep(ABORT_AT)
  watch(latest('b'), flag)
  await sleep(ABORT_AT)
  watch(latest('c'), flag)
  await settle()
  const olderRejects = older.rejected && older.early
  const sharedGoesOn = !logs.a.cancelled && other.settled && !other.rejected && value === 'a'
  const unsharedCancelled = logs.b.cancelled === true
  const parts = [olderRejects, sharedGoesOn, unsharedCancelled]
  return { olderRejects, sharedGoesOn, unsharedCancelled, passed: parts.filter(Boolean).length }
}
