# Changesets

The repository is a pnpm workspace (ADR 28): every package under `packages/` is versioned on its own, and the private root (`promisepilot-workspace`) is never versioned.

Run `pnpm changeset` to describe a user-facing change and pick the packages it affects. Changes that publish nothing (CI, docs, release tooling) need no changeset.

## Releasing

Open an ordinary PR that runs `pnpm changeset version` (bumps each affected `packages/*/package.json`, writes its `CHANGELOG.md`). Once it lands on `main`, the release workflow runs `scripts/release.mjs` (ADR 29), which goes through every public package in dependency order (the core first) and, independently for each:

- **publishes** it when its version is not on npm: `pnpm pack` (rewrites `workspace:` ranges, runs `prepack`), a check that the packed `package.json` has no `workspace:` left, then `npm publish <tarball>` through Trusted Publishing (OIDC, provenance; no npm token);
- **releases** it when its version has no GitHub release: the tag and release `<name>@<version>` (for example `promisepilot@0.2.0`, `@promisepilot/redis@0.1.0`) on the merged commit, with that version's section of the package's `CHANGELOG.md` as notes.

A failed run is finished by re-running the workflow (or `workflow_dispatch`): whatever is already published or released is skipped. `node scripts/release.mjs --dry-run` prints what would happen for the current tree without writing anything; CI runs it on every PR.

Tags are `<name>@<version>` from the next release on. The core's `0.1.0` keeps its tag `v0.1.0`, and the script counts a `v<version>` release of the core as released.

## A new scoped package

npm can add a trusted publisher only to a package that already exists, so the first version of each new `@promisepilot/*` package is published by the maintainer (ADR 29, stage-3 Q11). The npm organization `promisepilot` must exist first.

1. Add the package under `packages/<dir>` with `"publishConfig": { "access": "public", "provenance": true }`, `peerDependencies: { "promisepilot": ">=0.N.0 <1" }` and `devDependencies: { "promisepilot": "workspace:*" }`, at version `0.0.0` (the release script skips it until then), and a minor changeset that starts it at `0.1.0`.
2. When the version PR with its `0.1.0` lands, the release workflow fails on that package's publish (no trusted publisher yet) after publishing and releasing everything before it in dependency order. Check out that commit, build, and publish by hand:

   ```sh
   pnpm install --frozen-lockfile && pnpm -r build
   cd packages/<dir>
   pnpm pack                                         # rewrites workspace: ranges
   tar -xzOf promisepilot-<dir>-0.1.0.tgz package/package.json | grep workspace: # prints nothing
   npm publish promisepilot-<dir>-0.1.0.tgz --provenance=false # provenance needs CI
   ```

3. Add the trusted publisher on npmjs.com (package settings → Trusted Publisher → GitHub Actions: repository `nightlightmare/promisepilot`, workflow `release.yml`, no environment) or with `npm trust github`.
4. Re-run the release workflow: it sees `0.1.0` on npm and only creates the tag and GitHub release `@promisepilot/<dir>@0.1.0`. Every later version is published by the workflow.
