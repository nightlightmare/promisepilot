import pLimit from 'p-limit'

const limit = pLimit(2)
const base = '/api'
var twice = 1
var twice = 2
let counter = 0
let label = 'a'
;[label] = ['b']

export function load(id) {
  counter++
  return Promise.all([
    limit(fetch, `/items`),
    limit(fetch, `${base}/items/${id}`),
    limit(fetch, base, twice),
    limit(fetch, counter),
    limit(fetch, label),
    limit(fetch, arguments),
    limit(fetch, null, true, 1),
    limit(fetch, this),
  ])
}
