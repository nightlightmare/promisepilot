# Changesets

The repository is a pnpm workspace (ADR 28): every package under `packages/` is versioned on its own, and the private root (`promisepilot-workspace`) is never versioned.

Run `pnpm changeset` to describe a user-facing change and pick the packages it affects. To release, open an ordinary PR that runs `pnpm changeset version` (bumps each affected `packages/*/package.json`, writes its `CHANGELOG.md`). Once it lands on `main`, the release workflow publishes the version to npm (Trusted Publishing, provenance) and creates the tag and GitHub release.
