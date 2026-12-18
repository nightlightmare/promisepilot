import { dedupe } from 'promisepilot'

async function loadConfig(name: string): Promise<{ name: string }> {
  return { name }
}

export const sharedLoad = dedupe(loadConfig, { key: () => '' })
