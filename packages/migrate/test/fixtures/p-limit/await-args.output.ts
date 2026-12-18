import pLimit from 'p-limit'

import { createLimiter } from 'promisepilot'

// TODO(promisepilot-migrate): this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand
const limit = pLimit(2)

async function fetchUser(id: string): Promise<string> {
  return id
}

export async function load(ids: Promise<string>) {
  return limit(fetchUser, await ids)
}

// TODO(promisepilot-migrate): this use of p-limit is not converted: rewrite it with createLimiter by hand
export const inline = async (id: Promise<string>) => pLimit(1)(fetchUser, await id)

const nested = createLimiter({ concurrency: 1 })

export const later = nested.run(async () => {
  const value = await Promise.resolve(1)
  return value
})
