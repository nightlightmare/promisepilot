// size-limit makes every peer dependency external, but the budgets include the core functions the
// hooks wrap (ADR 35): only `react` stays external.
const reactExternal = (config) => ({ ...config, external: /^react($|\/)/ })

export default [
  {
    name: 'useDebouncedAsync() (with debounceAsync)',
    path: 'dist/index.js',
    import: '{ useDebouncedAsync }',
    modifyRolldownConfig: reactExternal,
    gzip: true,
    limit: '1.3 kB',
  },
  {
    name: 'useLatestAsync() (with latest)',
    path: 'dist/index.js',
    import: '{ useLatestAsync }',
    modifyRolldownConfig: reactExternal,
    gzip: true,
    limit: '1.0 kB',
  },
  {
    name: 'whole package',
    path: 'dist/index.js',
    modifyRolldownConfig: reactExternal,
    gzip: true,
    limit: '1.5 kB',
  },
]
