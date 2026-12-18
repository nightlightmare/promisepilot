const pLimit = require('p-limit')

const concurrency = 3
const limit = pLimit({ concurrency, rejectOnClear: false })
const shared = pLimit(1)

exports.enqueue = (task) => limit(task)

exports.cancel = () => {
  limit.clearQueue()
}

exports.once = pLimit(1)(async () => 'once')

exports.limiter = shared
