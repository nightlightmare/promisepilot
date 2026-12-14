import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: { index: 'src/index.ts' },
  format: ['esm', 'cjs'],
  dts: true,
  platform: 'neutral',
  target: 'es2022',
  clean: true,
  // Both builds start with the directive, so React Server Components bundlers treat the hooks as
  // client code (ADR 35). A directive inside the source would be dropped by the bundler.
  banner: { js: "'use client';" },
})
