import { retry } from 'promisepilot'

export function load(signal, minTimeout) {
  return retry(async () => fetch('/a', { signal }), {
      retries: 5,
      factor: 3,
      minDelay: minTimeout,
      maxDelay: 10_000,
      jitter: 'none',
      signal,
    })
}
