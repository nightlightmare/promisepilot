import pLimit from 'p-limit'

const awaited = pLimit(1)
const yielded = pLimit(1)

export async function nested(ids) {
  return awaited(fetch, String(await ids))
}

export function* generate(ids) {
  yield yielded(fetch, yield ids)
}
