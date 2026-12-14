# Changesets

Run `pnpm changeset` to describe a user-facing change. To release, open an ordinary PR that runs `pnpm changeset version` (bumps `package.json`, writes `CHANGELOG.md`). Once it lands on `main`, the release workflow publishes the version to npm (Trusted Publishing, provenance) and creates the tag and GitHub release.
