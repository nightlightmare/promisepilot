export interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(error: unknown): void
}

/** A promise the test settles by hand. */
export function deferred<T = void>(): Deferred<T> {
  const d = {} as Deferred<T>
  d.promise = new Promise<T>((res, rej) => {
    d.resolve = res
    d.reject = rej
  })
  return d
}

export interface Recorded<T> {
  args: unknown[]
  signal: AbortSignal
  d: Deferred<T>
}

/** Records every call of a function `(...args, signal) => Promise` and lets the test settle each one. */
export function recorder<T>(): { fn: (...all: unknown[]) => Promise<T>; calls: Recorded<T>[] } {
  const calls: Recorded<T>[] = []
  const fn = (...all: unknown[]): Promise<T> => {
    const d = deferred<T>()
    calls.push({ args: all.slice(0, -1), signal: all.at(-1) as AbortSignal, d })
    return d.promise
  }
  return { fn, calls }
}
