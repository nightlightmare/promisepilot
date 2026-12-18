import { createLimiter } from 'promisepilot'

const limit = createLimiter({ concurrency: 8 })

export function crawl(urls: string[]) {
  const limit = createLimiter({ concurrency: 2 })
  return urls.map((url) => limit.run(() => fetch(url)))
}

export function outer(urls: string[]) {
  return urls.map((url) => {
    const inner = createLimiter({ concurrency: 1 })
    return inner.run(() => limit.run(() => fetch(url)))
  })
}

export function shadow(limit: (fn: () => Promise<Response>) => Promise<Response>) {
  return limit(() => fetch('/'))
}
