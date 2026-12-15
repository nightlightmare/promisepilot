# Stage 4: first publish and trusted publisher for @promisepilot/migrate

`Needs: maintainer — publish @promisepilot/migrate@0.0.0 by hand on npm and add its trusted
publisher (nightlightmare/promisepilot, workflow release.yml).`

npm cannot attach a trusted publisher to a package that does not exist, so, as for
`@promisepilot/otel`, `/redis` and `/react`, the maintainer creates the package with a manual
`0.0.0` before the version PR that makes it `0.1.0` lands. After that, `scripts/release.mjs`
publishes every version through OIDC with provenance.

Spec: `docs/spec.md` §10 "Stage 4 → Codemod" (Package). Decisions: `docs/design/stage-4.md`
Q60; ADR 29, ADR 38, ADR 41.

## What to do

1. After draft 03 is merged (the package is on `main` at `0.0.0`), from that commit:
   `pnpm --filter @promisepilot/migrate build`, then in `packages/migrate`: `pnpm pack` and
   `npm publish <tgz> --access public` (npm ≥ 11.5.1, logged in as an owner of the
   `@promisepilot` organization).
2. On npmjs.com (or `npm trust github`), add the trusted publisher: repository
   `nightlightmare/promisepilot`, workflow `release.yml`, no environment.
3. Merge the version PR that makes the package `0.1.0`; check that `release.yml` publishes it
   with provenance and creates the release `@promisepilot/migrate@0.1.0`.

## Acceptance criteria

- [ ] `npm view @promisepilot/migrate versions` lists `0.0.0`.
- [ ] The trusted publisher is configured (the first OIDC publish must happen within npm's
      window for new configurations; do step 3 soon after step 2).
- [ ] `@promisepilot/migrate@0.1.0` is on npm with provenance, tagged and released on GitHub.
- [ ] `npx @promisepilot/migrate --version` prints `0.1.0`.

## Dependencies

Depends on 03.
