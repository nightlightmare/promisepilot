import { retry } from 'promisepilot'

export const a = () =>
  retry(({ attempt }) => (async function (n) {
    return arguments.length + n
  })(attempt), { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })

export const b = () => retry(({ attempt }) => (async (n = 1) => n)(attempt), { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })

export const attempt = async (n) => n

export const c = () => retry(({ attempt: attempt2 }) => attempt(attempt2), { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })
