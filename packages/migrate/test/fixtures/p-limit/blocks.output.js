import pLimit from 'p-limit'

export function twice(task) {
  {
    // TODO(promisepilot-migrate): this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand
    const limit = pLimit(1)
    limit(task)
  }
  {
    // TODO(promisepilot-migrate): this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand
    const limit = pLimit(2)
    limit(task)
  }
}
