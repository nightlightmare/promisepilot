import { createLimiter } from 'promisepilot'

const limit = createLimiter({ concurrency: 2 })

const api = {
  base: '/api',
  async get(path) {
    return fetch(this.base + path)
  },
}

export function loadAll(paths) {
  const jobs = []
  for (let i = 0; i < paths.length; i++) {
    // TODO(promisepilot-migrate): fn and its arguments are now read when the task starts, not when it is queued: check they do not change in between
    jobs.push(limit.run(() => fetch(paths[i])))
  }
  // TODO(promisepilot-migrate): fn and its arguments are now read when the task starts, not when it is queued: check they do not change in between
  jobs.push(limit.run(() => api.get('/status')))
  // TODO(promisepilot-migrate): fn and its arguments are now read when the task starts, not when it is queued: check they do not change in between
  jobs.push(limit.run(() => fetch(...paths)))
  return Promise.all(jobs)
}
