import pDebounce from 'p-debounce'

const loadConfig = async () => ({ debug: false })

export const sharedLoad = pDebounce.promise(loadConfig)

export const sharedFetch = pDebounce.promise(async (url) => fetch(url), { after: false })
