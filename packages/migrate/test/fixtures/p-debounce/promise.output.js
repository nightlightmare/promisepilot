import { dedupe } from 'promisepilot'

const loadConfig = async () => ({ debug: false })

export const sharedLoad = dedupe(loadConfig, { key: () => '' })

export const sharedFetch = dedupe(async (url) => fetch(url), { key: () => '' })
