# 22. Keyed limiter semantics the issue leaves open

- Status: accepted
- Date: 2026-12-14

## Context

Issue #16 fixes the `createKeyedLimiter({ ...LimiterOptions, maxKeys, idleTimeout })` API with
`run`, `get`, `delete` and `size`, says that every key gets its own limiter with the same options
(its own rate state, ADR 20), that only idle keys (nothing queued or running) are dropped, LRU
first over `maxKeys` and after `idleTimeout`, that a busy key is never dropped, and that there is
no global limit across keys. It does not say how idleness is observed without new branches in
`createLimiter`, when idle time starts, what counts as use, how expiry is scheduled, what happens
to a dropped or deleted key's limiter, or what is valid. The library principles also apply: an
already aborted signal never starts work, no listener or timer is left behind (an idle keyed
limiter must not keep the process alive or leak memory), and nothing rejects unhandled.

## Decision

- **Composition, not branches.** Every key's limiter is a plain `createLimiter(opts)`; the keyed
  limiter only uses its public API (`run`, `onIdle`, `size`, `pending`, `clear`). `createLimiter`
  is unchanged, so its budget and tree-shaking are unaffected.
- **Busy and idle.** A key is busy when its limiter has queued or running tasks
  (`size || pending`), whoever queued them, and idle otherwise. A paused limiter with queued tasks
  is busy; a paused limiter with nothing queued is idle. After `run(key, ...)` the keyed limiter
  waits for that limiter's `onIdle()` (one waiter per key at a time) and checks again when it
  resolves, since a task may have been added in between.
- **Idle time** starts when the key's last task settles (when `onIdle` resolves), or at the last
  `get(key)` of an idle key. `run` and `get` are the uses that order keys for LRU; `size` is not a
  use. Tasks run through `get(key).run(...)` directly are seen only when the keyed limiter next
  looks at that key: they keep it from being dropped (every drop checks `size || pending` first
  and waits for `onIdle` instead), but their time does not reset its idle time.
- **Lazy expiry, no timer.** Idle keys are kept in one insertion-ordered set, least recently used
  first, which is also oldest idle time first. `run`, `get` and `size` first drop, from the front,
  every idle key that has been idle for `idleTimeout` or that is over `maxKeys`. There is no
  timer: observably a key is gone `idleTimeout` after it became idle (every way to observe it
  drops it first), an idle keyed limiter never keeps the process alive, and an unreferenced keyed
  limiter is collected with all its keys. Expired keys stay in memory until the next call, at most
  `maxKeys` of them.
- **`maxKeys`.** Creating a key first drops LRU idle keys until there is room for it, so the new
  key is not the one dropped. When busy keys alone exceed `maxKeys`, the key is still created
  (`size` > `maxKeys`), and idle keys, even one just created by `get`, are dropped at the next
  call while the count is over. When a busy key becomes idle while over `maxKeys`, the LRU idle
  keys are dropped at once.
- **Dropping forgets state.** A dropped key's limiter is forgotten with its state (paused,
  `setConcurrency`, rate state); its next use creates a fresh limiter from the options. A limiter
  object obtained from `get` before the drop keeps working but is no longer the key's.
- **`delete(key)`** forgets the key, then calls `clear()` on its limiter: queued tasks reject with
  `QueueClearedError` (`cause` undefined), running tasks finish on the forgotten limiter and do not
  bring the key back. Unknown keys are ignored.
- **Abort.** `run` with an already aborted signal rejects with its `AbortError` before touching
  the keys: no key is created or refreshed and `fn` is not called. Every other abort path is the
  per-key limiter's (ADR 5): one `abort` listener per signal per key limiter, removed when no task
  of that limiter uses it. The keyed limiter adds no listeners, and the `onIdle` waiters never
  reject.
- **Validation at creation.** `maxKeys` is an integer ≥ 1 or `Infinity`; `idleTimeout` is a number
  ≥ 0 or `Infinity` (`0`: drop as soon as idle; `Infinity`: only LRU drops keys). Anything else,
  `NaN` included, throws `RangeError` (`Invalid <option>`). The limiter options are validated
  by creating one throwaway limiter, so a bad `concurrency` or `rate` throws from
  `createKeyedLimiter()` rather than at the first key.
- **Keys** are `Map` keys (`SameValueZero`); `Key` defaults to `string`.

## Consequences

The keyed limiter costs nothing to code that does not import it. Idle keys cost one small limiter
each until they are dropped, bounded by `maxKeys`. Code that runs tasks through `get(key).run`
gets the never-drop-while-busy guarantee but a less precise idle time; `run(key, ...)` is the
documented way. A timer-based expiry would free memory without a call but would keep the process
alive for up to `idleTimeout` (or need runtime-specific `unref`), which the library avoids.
