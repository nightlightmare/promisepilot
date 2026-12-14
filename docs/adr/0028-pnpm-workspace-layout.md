# 28. A pnpm workspace, with the core moved to packages/promisepilot

- Status: accepted
- Date: 2026-12-14

## Context

Stage 3 adds scoped packages (`@promisepilot/redis`, `@promisepilot/otel`, `@promisepilot/react`;
codemod `@promisepilot/migrate` in stage 4) that implement or wrap core types and are released
with changesets. Today the repository is a single package at its root. In a workspace, changesets
treats the root `package.json` as the root package and never versions it, so a published package
cannot stay at the root.

## Decision

- The repository becomes a pnpm workspace (`pnpm-workspace.yaml`: `packages/*`). The root
  `package.json` is private and holds only shared dev tooling and workspace scripts.
- The core moves to `packages/promisepilot/` with everything package-specific: `src`, `test`,
  `bench`, the smoke script, `tsdown.config.ts`, its `size-limit` list and `CHANGELOG.md`.
- Repository-wide files stay at the root: `docs/` (spec, ADRs, design logs), `GLOSSARY.md`,
  `CLAUDE.md`, `.changeset/`, `.github/`, lint and format config, a base `tsconfig`, a root
  `vitest.config.ts` with one project per package, `README.md` and `LICENSE`.
- The root `README.md` stays the core's full README (the GitHub landing page). A `prepack` script
  copies it and `LICENSE` into `packages/promisepilot/` (git-ignored copies), so npm shows the
  same text. Scoped packages have their own README and get `LICENSE` copied the same way.
- Packages are versioned independently. Integrations depend on the core through
  `peerDependencies` (ADR 29).

## Consequences

Paths change in CI, docs and contributor habits (`pnpm --filter promisepilot ...`), and `git log`
of moved files needs `--follow`. The move is one mechanical PR with no published change. Going
back to a single package would mean moving integrations to other repositories.

## Implementation notes

- The root `vitest.config.ts` only lists `packages/*` as projects (Vitest reads coverage options
  from the root config alone); `pnpm -r coverage` runs each package's own config, so the core keeps
  its thresholds and writes `packages/promisepilot/coverage/`.
- Bench-only dev dependencies (`tinybench`, `p-limit`, `p-queue`, `p-retry`) live in the core's
  `package.json`; shared tooling stays at the root.
- The core's `repository` field gains `"directory": "packages/promisepilot"`, so npm links to the
  package's directory and provenance points at it. The tarball's file list is unchanged.
