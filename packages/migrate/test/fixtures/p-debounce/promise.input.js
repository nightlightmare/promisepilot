import pDebounce from 'p-debounce'

const loadConfig = async () => ({ debug: false })

export const sharedLoad = pDebounce.promise(loadConfig)

export const sharedFetch = pDebounce.promise(
  /** @param {string} url */
  async (url) => fetch(url),
  { after: false },
)
