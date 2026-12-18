import pLimit from 'p-limit'

// TODO(promisepilot-migrate): this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand
const awaited = pLimit(1)
// TODO(promisepilot-migrate): this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand
const yielded = pLimit(1)

export async function nested(ids) {
  return awaited(fetch, String(await ids))
}

export function* generate(ids) {
  yield yielded(fetch, yield ids)
}
