import pLimit from 'p-limit'

const limit = pLimit(8)

export function crawl(urls: string[]) {
  const limit = pLimit(2)
  return urls.map((url) => limit(() => fetch(url)))
}

export function outer(urls: string[]) {
  return urls.map((url) => {
    const inner = pLimit(1)
    return inner(() => limit(() => fetch(url)))
  })
}

export function shadow(limit: (fn: () => Promise<Response>) => Promise<Response>) {
  return limit(() => fetch('/'))
}
