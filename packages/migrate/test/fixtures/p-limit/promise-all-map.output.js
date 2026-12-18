import { createLimiter } from 'promisepilot'

const limit = createLimiter({ concurrency: 2 })

export async function loadAll(urls) {
  return Promise.all(urls.map((u) => limit.run(() => fetch(u))))
}
