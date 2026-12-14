# Stage 3: move to a pnpm workspace with the core in packages/promisepilot

Stage 3 (`docs/spec.md` §10, `docs/design/stage-3.md` Q1–Q4, Q12–Q15, ADR 28). Mechanical move;
no published change. Blocks every other stage-3 slice.

## What to build

- `pnpm-workspace.yaml` with `packages/*`. The root `package.json` becomes private
  (`"name": "promisepilot-workspace"`) with shared dev tooling and workspace scripts
  (`lint`, `format`, `format:check`, `typecheck`, `test`, `coverage`, `build`, `size`,
  `check:publish`, `changeset`), each running `pnpm -r` where per package.
- `git mv` into `packages/promisepilot/`: `src`, `test`, `bench`, `scripts/smoke.mjs`,
  `tsdown.config.ts`, `CHANGELOG.md`, and the package fields of `package.json` (name, version,
  exports, files, publishConfig, keywords, `size-limit`, engines, scripts). Root keeps `docs/`,
  `GLOSSARY.md`, `CLAUDE.md`, `.changeset/`, `.github/`, `.oxlintrc.json`, `.oxfmtrc.json`,
  `README.md`, `LICENSE`, `scripts/coverage-badge.mjs`.
- `tsconfig.base.json` at the root; `packages/promisepilot/tsconfig.json` extends it. Root
  `vitest.config.ts` uses `test.projects: ['packages/*']`; the core's project keeps its coverage
  config.
- `prepack` in `packages/promisepilot` copies `../../README.md` and `../../LICENSE` into the
  package; both copies are git-ignored. `files` still lists only `dist` (npm adds README and
  LICENSE).
- CI (`.github/workflows/ci.yml`): same jobs, run per package (`pnpm -r ...`, smoke via
  `pnpm --filter promisepilot smoke`); the coverage badge reads the core's
  `coverage/coverage-summary.json` at its new path.
- `release.yml` keeps working for the core alone until slice 02 lands (update the paths it reads:
  `packages/promisepilot/package.json`, `packages/promisepilot/CHANGELOG.md`, run `npm publish`
  in that directory).
- Update paths in `docs/spec.md` §5 if they differ, `docs/benchmarks.md`, `.changeset/README.md`
  and the README's contributor notes.

## Acceptance criteria

- [ ] `pnpm install`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm coverage`,
      `pnpm build`, `pnpm size`, `pnpm check:publish` pass from the root; coverage unchanged.
- [ ] `pnpm --filter promisepilot pack` produces a tarball identical in content to `0.1.0`'s layout
      (`dist`, `package.json`, `README.md`, `LICENSE`); `publint` and `attw` pass on it.
- [ ] Dist smoke passes on Node 20, Bun and Deno in CI.
- [ ] `pnpm changeset status` lists `promisepilot` as a package (the root is not versioned).
- [ ] `git log --follow` works for moved files (moves done with `git mv`, no edits in the same
      commit).
- [ ] No changeset (nothing published changes).

## Dependencies

None.
