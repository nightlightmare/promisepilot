# Stage 3: create the @promisepilot npm scope and bootstrap trusted publishing

Stage 3 (`docs/design/stage-3.md` Q6, Q11, ADR 29). Maintainer task (`ready-for-human`).

## What to do

Needs: maintainer — npm account owning `promisepilot`.

- [ ] Needs: maintainer — create the npm organization `promisepilot` (free plan, public
      packages), so that `@promisepilot/*` names can be published. Do this before any scoped
      package's first version PR is merged.
- [ ] Needs: maintainer — for each scoped package (`@promisepilot/redis`, `@promisepilot/otel`,
      `@promisepilot/react`), when its first version PR (`0.1.0`) has landed on `main`: from that
      commit run `pnpm install && pnpm --filter <name> build && cd packages/<dir> && pnpm pack &&
      npm publish <tarball> --access public` with npm ≥ 11.5.1 (provenance is not available
      locally: publish with `--provenance=false`).
- [ ] Needs: maintainer — right after that, add the package's trusted publisher (GitHub Actions,
      repository `nightlightmare/promisepilot`, workflow `release.yml`, no environment) on
      npmjs.com or with `npm trust github <name> --file release.yml --repo
      nightlightmare/promisepilot`, and set "Require two-factor authentication and disallow
      tokens" in the package's publishing access.
- [ ] Re-run the release workflow (or wait for the next push): it creates the
      `<name>@0.1.0` tag and GitHub release without publishing again.
- [ ] Optional. Needs: maintainer — an Upstash Redis database and its REST URL and token as
      repository secrets (`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`), only if a live
      Upstash smoke test is wanted in addition to the emulator (slice 07).

## Acceptance criteria

- [ ] `npm view @promisepilot/<name>` shows `0.1.0` for each scoped package, and the next version
      of each is published by the workflow with provenance.
- [ ] No npm token is stored in the repository or its secrets.

## Dependencies

Depends on 02. Each package step depends on that package's slice (07, 08, 09) being merged.
