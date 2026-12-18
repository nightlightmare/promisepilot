---
'@promisepilot/migrate': minor
---

First release of `@promisepilot/migrate`: `npx @promisepilot/migrate [paths…]` (bin
`promisepilot-migrate`) rewrites `p-debounce` code to promisepilot on jscodeshift's runner.
`pDebounce(fn, wait)` becomes `debounceAsync(fn, wait)` (`before: true` → `leading: true,
trailing: false`) and `pDebounce.promise(fn)` becomes `dedupe(fn, { key: () => '' })`; anything
that would not behave the same stays as it was with a `// TODO(promisepilot-migrate): …` comment
(idempotent). ESM and CommonJS, scope-aware references, merged and aliased `promisepilot`
imports, parser per file (`ts`, `tsx`, `babel`). Flags `--dry`, `--print`, `--only`, `--parser`,
`--extensions`, `--ignore-pattern`, `--run-in-band`, `--force`, `--silent`; refuses to write on a
dirty git tree; prints a summary with every TODO's `file:line`; exits `1` only when a file fails.
`./transform` is exported (CommonJS) for the jscodeshift CLI. Node ≥ 20.
