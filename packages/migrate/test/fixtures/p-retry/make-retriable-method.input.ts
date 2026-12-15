import { makeRetriable } from 'p-retry'

declare const client: { get(path: string): Promise<string> }

export const get = makeRetriable(client.get, { retries: 2 })

export const save = makeRetriable(async function (this: unknown, path: string) {
  return String(this) + path
})
