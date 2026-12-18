import pRetry from 'p-retry'

export function load(signal, minTimeout) {
  return pRetry(async () => fetch('/a', { signal }), {
    retries: 5,
    factor: 3,
    minTimeout,
    maxTimeout: 10_000,
    randomize: false,
    signal,
  })
}
