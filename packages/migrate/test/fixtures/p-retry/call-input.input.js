import pRetry from 'p-retry'

const makeFetcher = (url) => async () => fetch(url)

export const load = (url) => pRetry(makeFetcher(url), { retries: 2 })
