import { createLimiter } from 'promisepilot'

export const one = createLimiter({ concurrency: 1 }).run(() => fetch('/one'))

export const two = createLimiter({ concurrency: 2 }).run(() => fetch('/two'))
