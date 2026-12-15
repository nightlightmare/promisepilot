import { retry } from 'promisepilot'

declare function load(page: number, attempt: number): Promise<string>

export const first = (page: number) => retry(async ({ attempt: n }) => load(page, n), { retries: 3, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })

export const second = (page: number) => retry(async function({ attempt }) { return load(page, attempt) }, { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })
