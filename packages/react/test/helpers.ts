import { afterEach, beforeEach, expect } from 'vitest'

export interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(error: unknown): void
}

export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

type Listener = (reason: unknown) => void
const proc = (
  globalThis as unknown as {
    process: { on(e: string, l: Listener): void; off(e: string, l: Listener): void }
  }
).process

/** Fails each test of the file when a promise rejection was left unhandled while it ran. */
export function failOnUnhandledRejections(): void {
  let seen: unknown[] = []
  const listener: Listener = (reason) => seen.push(reason)
  beforeEach(() => {
    seen = []
    proc.on('unhandledRejection', listener)
  })
  afterEach(async () => {
    // Give rejections a macrotask to be reported.
    await new Promise((resolve) => setTimeout(resolve, 0))
    proc.off('unhandledRejection', listener)
    expect(seen).toEqual([])
  })
}
