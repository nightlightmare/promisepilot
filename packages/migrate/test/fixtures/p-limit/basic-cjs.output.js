'use strict'

const { createLimiter } = require('promisepilot')

const limit = createLimiter({ concurrency: 4 })

const fetchJson = async (url) => {
  const response = await fetch(url)
  return response.json()
}

async function load(urls) {
  const jobs = urls.map((url) => limit.run(() => fetchJson(url)))
  console.log(`${limit.pending} running, ${limit.size} queued, at most ${limit.concurrency}`)
  return Promise.all(jobs)
}

function slowDown() {
  limit.setConcurrency(1)
}

module.exports = { load, slowDown }
