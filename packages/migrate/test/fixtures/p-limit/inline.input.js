import pLimit from 'p-limit'

export const one = pLimit(1)(() => fetch('/one'))

export const two = pLimit(2)(fetch, '/two')
