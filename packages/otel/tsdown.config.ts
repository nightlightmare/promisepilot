import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: { index: 'src/index.ts' },
  format: ['esm', 'cjs'],
  dts: true,
  platform: 'neutral',
  target: 'es2022',
  // Without `paths`: `promisepilot` resolves to the built core, and peers stay external.
  tsconfig: 'tsconfig.build.json',
  clean: true,
})
