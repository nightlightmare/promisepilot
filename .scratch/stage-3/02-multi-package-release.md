# Stage 3: release every workspace package (pnpm pack, npm publish, per-package tags)

Stage 3 (`docs/design/stage-3.md` Q7–Q11, Q17, ADR 29).

## What to build

- `scripts/release.mjs` (Node, no dependencies), called by `.github/workflows/release.yml`
  instead of the inline version check. For every non-private package under `packages/`, in
  dependency order (topological over `dependencies` and `peerDependencies`; the core first):
  - **publish** when `npm view <name>@<version> version` fails: `pnpm pack` in the package
    directory, fail if the packed `package.json` contains `workspace:`, then
    `npm publish <tarball>` (provenance and `access: public` come from `publishConfig`);
  - **release** when `gh release view <name>@<version>` fails: create the release with tag
    `<name>@<version>` on `$GITHUB_SHA` and notes from that version's section of the package's
    `CHANGELOG.md` (the existing `awk` logic, moved into the script).
    The two checks are independent, so a re-run finishes a half-done release and a version first
    published by hand only gets its tag and release.
- `release.yml`: keep the file name (the core's trusted publisher references it), keep
  `id-token: write` and `contents: write`, `npm install -g npm@latest` (≥ 11.5.1), and run the
  script whenever any package needs work (the script exits early when nothing does; install and
  build only then).
- `.changeset/config.json`: keep `access: public`, `updateInternalDependencies: patch`; document in
  `.changeset/README.md` that tags are now `<name>@<version>` and how a new scoped package is
  bootstrapped (slice 03).
- A unit test for the release script's pure parts (package ordering, changelog section extraction,
  `workspace:` check) run by the root test command, or a `--dry-run` mode exercised in CI on every
  PR.

## Acceptance criteria

- [ ] `node scripts/release.mjs --dry-run` in CI prints, for the current tree, which packages
      would be published and released, without network writes.
- [ ] Tests cover ordering (core before dependents), the changelog section of a given version, and
      the `workspace:` guard.
- [ ] The next core release is tagged `promisepilot@<version>`; `v0.1.0` is untouched.
- [ ] No npm token or new secret anywhere.
- [ ] `.changeset/README.md` and the README's release notes updated.
- [ ] No changeset (no package change).

## Dependencies

Depends on 01.
