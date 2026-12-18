const pLimit = require('p-limit')

const { createLimiter } = require('promisepilot')

const concurrency = 3
const limit = createLimiter({ concurrency })
// TODO(promisepilot-migrate): this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand
const shared = pLimit(1)

exports.enqueue = (task) => limit.run(() => task())

exports.cancel = () => {
  // TODO(promisepilot-migrate): clear() rejects the queued calls with QueueClearedError (clearQueue() left them pending): handle that rejection where they are awaited
  limit.clear()
}

exports.once = createLimiter({ concurrency: 1 }).run(async () => 'once')

exports.limiter = shared
