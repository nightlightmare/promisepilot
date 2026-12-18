import pLimit from 'p-limit'

// TODO(promisepilot-migrate): this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand
let limit = pLimit(2)

export function reset(n) {
  // TODO(promisepilot-migrate): this use of p-limit is not converted: rewrite it with createLimiter by hand
  limit = pLimit(n)
}

export const enqueue = (task) => limit(task)
