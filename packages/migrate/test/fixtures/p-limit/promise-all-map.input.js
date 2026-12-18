import pLimit from 'p-limit'

const limit = pLimit(2)

export async function loadAll(urls) {
  return Promise.all(urls.map((u) => limit(() => fetch(u))))
}
