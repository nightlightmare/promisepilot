# Changesets

Run `pnpm changeset` to describe a user-facing change. To release, open an ordinary PR that runs `pnpm changeset version` (bumps `package.json`, writes `CHANGELOG.md`). Once it lands on `main`, the release workflow stages the version on npm and creates the tag and GitHub release; a maintainer approves the staged version with 2FA on npmjs.com (or `npm stage approve`) to publish it.
