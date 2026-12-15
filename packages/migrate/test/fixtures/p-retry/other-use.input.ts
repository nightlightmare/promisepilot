import pRetry, { makeRetriable } from 'p-retry'

export default pRetry

export const a = () => pRetry()

export const b = (args: [() => Promise<number>]) => pRetry(...args)

export const c = makeRetriable<(id: string) => Promise<string>>(async (id) => id)
