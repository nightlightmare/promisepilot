import { defineConfig } from 'tsdown'

export default defineConfig([
  {
    // The bin: ESM, run by Node. jscodeshift stays external (a runtime dependency).
    entry: { cli: 'src/bin.ts' },
    format: ['esm'],
    platform: 'node',
    target: 'node20',
    clean: true,
    dts: false,
    banner: { js: '#!/usr/bin/env node' },
    fixedExtension: false,
  },
  {
    // The transform: CommonJS, because jscodeshift's workers `require` it by path (ADR 41).
    entry: { transform: 'src/transform.ts' },
    format: ['cjs'],
    platform: 'node',
    target: 'node20',
    clean: false,
    dts: true,
    // `exports.default`, as the types say (attw); jscodeshift's worker unwraps `.default`.
    cjsDefault: false,
  },
])
