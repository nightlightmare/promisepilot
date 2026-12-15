import pLimit from 'p-limit'

const limit = pLimit(2)

const api = {
  base: '/api',
  async get(path) {
    return fetch(this.base + path)
  },
}

export function loadAll(paths) {
  const jobs = []
  for (let i = 0; i < paths.length; i++) {
    jobs.push(limit(fetch, paths[i]))
  }
  jobs.push(limit(api.get, '/status'))
  jobs.push(limit(fetch, ...paths))
  return Promise.all(jobs)
}
