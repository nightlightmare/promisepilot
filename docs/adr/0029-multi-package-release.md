# 29. Releasing several packages: pack with pnpm, publish with npm, tag per package

- Status: accepted
- Date: 2026-12-14
- Amends: the release flow of PR #28 (`.github/workflows/release.yml`)

## Context

The release workflow publishes one package: on every push to `main` it checks whether
`promisepilot@<version>` is on npm (or has a GitHub release `v<version>`), runs `npm publish`
through Trusted Publishing (OIDC, provenance), and creates the tag and release. npm, not pnpm, is
used because npm performs the OIDC token exchange. With a workspace (ADR 28), several packages
release independently, integrations reference the core with `workspace:` ranges in development,
and `npm publish` does not rewrite the `workspace:` protocol. npm can attach a trusted publisher
only to a package that already exists. Changesets 3 bumps a package whose peer dependency was
released only when the new version leaves the declared range.

## Decision

- `scripts/release.mjs`, run by the existing `release.yml` (same file name, so the core's trusted
  publisher keeps working), walks the non-private packages under `packages/` in dependency order
  (the core first). For each one, independently:
  - **publish** if `npm view <name>@<version>` fails: `pnpm pack` (rewrites `workspace:` ranges and
    runs `prepack`), fail if the packed `package.json` still contains `workspace:`, then
    `npm publish <tarball>` (npm ≥ 11.5.1, OIDC, provenance, `access: public` from
    `publishConfig`);
  - **release** if no GitHub release `<name>@<version>` exists: tag the commit
    `<name>@<version>` and create the release from that version's section of the package's
    `CHANGELOG.md`.
    Checking the two separately lets a re-run finish whatever an earlier run left, including a first
    publish done by hand.
- Tags are `<name>@<version>` for every package from the next release on (`promisepilot@0.2.0`,
  `@promisepilot/redis@0.1.0`). The existing `v0.1.0` stays.
- Integrations declare `peerDependencies: { "promisepilot": ">=0.N.0 <1" }` (N: the first core
  minor with the API they need) and `devDependencies: { "promisepilot": "workspace:*" }`; never a
  runtime `dependencies` entry, so an app has one copy of the core and its error classes.
- **First publish of a new package** is done by the maintainer: when the package's first version
  PR lands, run `pnpm pack` and `npm publish <tgz>` from that commit, then add the trusted
  publisher (`nightlightmare/promisepilot`, workflow `release.yml`) on npmjs.com or with
  `npm trust github`. The workflow then only tags and releases that version; every later version
  goes through OIDC. The npm organization `promisepilot` must exist first.

## Consequences

No npm token is ever stored. Each new scoped package needs one manual step from the maintainer.
`pnpm pack` and `npm publish` run once per unpublished package, so a release of the core alone
touches nothing else. When the core reaches 1.0, every integration's peer range must be widened in
the same release.
