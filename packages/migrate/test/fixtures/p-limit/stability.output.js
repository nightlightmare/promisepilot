import { createLimiter } from 'promisepilot'

const limit = createLimiter({ concurrency: 2 })
const base = '/api'
var twice = 1
var twice = 2
let counter = 0
let label = 'a'
;[label] = ['b']

export function load(id) {
  counter++
  // TODO(promisepilot-migrate): fn and its arguments are now read when the task starts, not when it is queued: check they do not change in between
  return Promise.all([
    limit.run(() => fetch(`/items`)),
    limit.run(() => fetch(`${base}/items/${id}`)),
    limit.run(() => fetch(base, twice)),
    limit.run(() => fetch(counter)),
    limit.run(() => fetch(label)),
    limit.run(() => fetch(arguments)),
    limit.run(() => fetch(null, true, 1)),
    limit.run(() => fetch(this)),
  ])
}
