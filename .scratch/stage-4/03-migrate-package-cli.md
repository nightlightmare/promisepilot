# Stage 4: @promisepilot/migrate package, CLI and the p-debounce transform

Create `packages/migrate` (`@promisepilot/migrate`, bin `promisepilot-migrate`): the CLI on
jscodeshift's runner, the shared transform machinery, and the first per-library pass
(`p-debounce`, the simplest), so the package works end to end. Drafts 04–06 add the other passes.

Spec: `docs/spec.md` §8 (packages table), §10 "Stage 4 → Codemod". Decisions:
`docs/design/stage-4.md` Q38–Q45, Q49–Q61; ADR 41.

## What to build

- Package skeleton like `packages/react`: `package.json` (`version: 0.0.0`, `bin:
  { "promisepilot-migrate": "./dist/cli.js" }`, `exports: { "./transform": … (CommonJS + types),
  "./package.json" }`, `dependencies: { "jscodeshift": "^17.4.1" }`, devDependencies
  `promisepilot: workspace:*`, `p-debounce`, `@types/jscodeshift` if needed; `engines.node >=20`,
  `publishConfig` public + provenance, `files: ["dist"]`), `tsconfig.json`, `tsdown.config.ts`
  (CLI as ESM with a `#!/usr/bin/env node` banner; `transform` as CJS), `vitest.config.ts` with
  100 % thresholds, `CHANGELOG.md` is created by changesets.
- `src/cli.ts`: `main(argv, deps)` (deps: runner, git, stdout/stderr, cwd) with `node:util`
  `parseArgs`; flags of Q51 (`--dry`, `--print`, `--only`, `--parser`, `--extensions`,
  `--ignore-pattern`, `--run-in-band`, `--force`, `--silent`, `--help`, `--version`); paths
  default `.`; git guard of Q54; calls `require('jscodeshift/src/Runner').run(transformPath,
  paths, { … , babel: false, gitignore: true, ignorePattern: ['**/node_modules/**', …] })`;
  summary and exit codes of Q55 and Q53. `bin/cli` is a one-line call of `main`.
- `src/transform.ts`: the jscodeshift transform. Picks the parser per file (Q52; option
  `promisepilotParser` forces one), skips files that import none of the source packages, runs the
  enabled passes (`only` option), reports TODOs through `api.report` and counts through
  `api.stats`.
- Shared helpers (`src/lib/`): finding a source package's bindings in ESM and CJS (Q44, including
  the TODO cases), scope-aware reference lookup (Q45), classifying every use of a binding so a
  pass can convert all or nothing (Q41), adding/merging the `promisepilot` import or `require`
  with aliasing on a clash, removing an unused source import, inserting an idempotent TODO line
  comment from a message table (Q43), quote style detection (Q56).
- `src/passes/p-debounce.ts`: every row of Q49.
- `scripts/check-pack.mjs` (as react's, adapted: no `workspace:` range; `README.md`, `LICENSE`,
  `dist/cli.js` with the shebang, `dist/transform.cjs`); `check:publish` runs check-pack, then
  `publint`, then `attw --pack . --profile node16`; `scripts/smoke.mjs` runs the built CLI with
  `--dry --run-in-band` on a copied fixture directory and asserts the summary; `prepack` copies
  `LICENSE`.
- CI: the `smoke` job's `node20` leg runs `node packages/migrate/scripts/smoke.mjs`; no Bun/Deno
  legs for this package (Q59). `pnpm -r size` skips it (no `size` script).

## Acceptance criteria

- [ ] Fixture pairs `test/fixtures/p-debounce/<case>.input.<ext>`/`.output.<ext>` for every row
      of Q49, in ESM and CJS, `.js`, `.ts` and `.tsx`, plus: aliased import, a shadowed local
      named like the import, an existing `promisepilot` import to merge into, a clashing local
      `debounceAsync`, `import * as`, a re-export, a type-only use, a file without p-debounce
      (untouched, reported as skipped).
- [ ] Idempotency test over every fixture output.
- [ ] Output fixtures without a TODO type-check against the workspace `promisepilot`
      (`tsconfig.fixtures.json` included in `typecheck`).
- [ ] Behaviour test: `pDebounce(fn, wait, { before: true })` vs the rewritten `debounceAsync`
      on a sequence of calls give the same results (real p-debounce, manual clock or fake
      timers).
- [ ] CLI tests in-process: every flag, usage errors (exit 2), dirty tree refused without
      `--force` and allowed with `--dry`/`--print`/`--force`, not a git repo, summary content,
      exit 1 on a parse error; one real run in band on a temporary directory.
- [ ] 100 % coverage of `src` (the bin file excluded).
- [ ] `pnpm -r build`, `check:publish` and the Node 20 smoke pass; `node scripts/release.mjs
      --dry-run` lists the package as skipped (`0.0.0`).
- [ ] `packages/migrate/README.md`: usage, flags, supported packages and what is converted, the
      TODO message table with manual fixes, limits (Node only, no package.json edits, run your
      formatter). Root README "Migrating" starts with `npx @promisepilot/migrate`.
- [ ] `docs/spec.md` §10 Codemod: mark the package and the p-debounce pass implemented.
- [ ] Changeset: `@promisepilot/migrate` minor (first release `0.1.0`).

## Dependencies

None. Draft 07 (`Needs: maintainer`) follows once this is on `main`.
