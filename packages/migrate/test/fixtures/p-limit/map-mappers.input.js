import pLimit from 'p-limit'
import { parse } from './parse.js'

const limit = pLimit(2)
let reassignable = async (id) => id
const constant = async (id) => id
const rest = async (...ids) => ids
const notAFunction = globalThis.load

export function loadAll(ids, mapper) {
  return Promise.all([
    limit.map(ids, fetch),
    limit.map(ids, parse),
    limit.map(ids, mapper),
    limit.map(ids, reassignable),
    limit.map(ids, constant),
    limit.map(ids, rest),
    limit.map(ids, notAFunction),
    limit.map(ids, async () => 1),
  ])
}

export function swap() {
  reassignable = async () => 0
}
