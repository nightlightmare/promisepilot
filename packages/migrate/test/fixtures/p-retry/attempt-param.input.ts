import pRetry from 'p-retry'

declare function load(page: number, attempt: number): Promise<string>

export const first = (page: number) => pRetry(async (n: number) => load(page, n), { retries: 3 })

export const second = (page: number) => pRetry(async function (attempt) { return load(page, attempt) })
