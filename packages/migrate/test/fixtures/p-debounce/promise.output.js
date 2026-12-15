import { dedupe } from 'promisepilot'

const loadConfig = async () => ({ debug: false })

export const sharedLoad = dedupe(loadConfig, { key: () => '' })

export const sharedFetch = dedupe(
  /** @param {string} url */
  async (url) => fetch(url),
  { key: () => '' },
)
