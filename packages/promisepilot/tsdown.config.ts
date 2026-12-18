import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    retry: 'src/retry/index.ts',
    limiter: 'src/limiter/index.ts',
    timing: 'src/timing/index.ts',
    breaker: 'src/breaker/index.ts',
    batch: 'src/batch/index.ts',
    hedge: 'src/hedge/index.ts',
    distributed: 'src/distributed/index.ts',
    testing: 'src/testing/index.ts',
    observe: 'src/observe/index.ts',
    fetch: 'src/fetch/index.ts',
    cache: 'src/cache/index.ts',
  },
  format: ['esm', 'cjs'],
  dts: true,
  platform: 'neutral',
  target: 'es2022',
  clean: true,
})
