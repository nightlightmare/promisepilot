import pDebounce from 'p-debounce'

const refresh = async (id) => id

export const trailing = pDebounce(async (id) => refresh(id), 1000, { before: false })

export const empty = pDebounce(async (id) => refresh(id), 1000, {})
