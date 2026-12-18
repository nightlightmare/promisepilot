'use strict'

const pLimit = require('p-limit')

const limit = pLimit(4)

const fetchJson = async (url) => {
  const response = await fetch(url)
  return response.json()
}

async function load(urls) {
  const jobs = urls.map((url) => limit(fetchJson, url))
  console.log(`${limit.activeCount} running, ${limit.pendingCount} queued, at most ${limit.concurrency}`)
  return Promise.all(jobs)
}

function slowDown() {
  limit.concurrency = 1
}

module.exports = { load, slowDown }
