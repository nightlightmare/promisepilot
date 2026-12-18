import { createLimiter } from 'promisepilot'
import { parse } from './parse.js'

const limit = createLimiter({ concurrency: 2 })
let reassignable = async (id) => id
const constant = async (id) => id
const rest = async (...ids) => ids
const notAFunction = globalThis.load

export function loadAll(ids, mapper) {
  // TODO(promisepilot-migrate): fn and its arguments are now read when the task starts, not when it is queued: check they do not change in between
  return Promise.all([
    Promise.all(Array.from(ids, (item, index) => limit.run(() => fetch(item, index)))),
    Promise.all(Array.from(ids, (item, index) => limit.run(() => parse(item, index)))),
    Promise.all(Array.from(ids, (item, index) => limit.run(() => mapper(item, index)))),
    Promise.all(
      Array.from(ids, (item, index) => limit.run(() => reassignable(item, index)))
    ),
    Promise.all(Array.from(ids, (item) => limit.run(() => constant(item)))),
    Promise.all(Array.from(ids, (item, index) => limit.run(() => rest(item, index)))),
    Promise.all(
      Array.from(ids, (item, index) => limit.run(() => notAFunction(item, index)))
    ),
    Promise.all(Array.from(ids, (item) => limit.run(() => (async () => 1)()))),
  ])
}

export function swap() {
  reassignable = async () => 0
}
