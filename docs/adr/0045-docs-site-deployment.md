# 45. The docs site deploys to GitHub Pages from every push to `main`

- Status: accepted
- Date: 2026-12-18
- Design: `docs/design/promo.md` Q25–Q27, Q31

## Context

The site (ADR 44) has to stay in step with the README, the generated comparison and the codemod
fixtures. GitHub Pages can publish from a branch or from an Actions artifact. llmmend deploys its
playground with an Actions workflow on every push to `main`.

## Decision

- `.github/workflows/pages.yml`: on `push` to `main` and `workflow_dispatch`; a build job
  (`contents: read`) runs `pnpm site:build` and uploads `site/dist` with
  `actions/upload-pages-artifact`; a deploy job (`pages: write`, `id-token: write`, environment
  `github-pages`) runs `actions/deploy-pages`. Concurrency group `pages`, a running deployment is
  not cancelled.
- Pull requests are gated by a `site` job in `ci.yml` (build, unit tests, end-to-end tests with
  axe); the Pages workflow does not repeat the tests.
- Published at `https://nightlightmare.github.io/promisepilot/`; no custom domain.
- The only build input from settings is the optional repository variable
  `GOOGLE_SITE_VERIFICATION` (a Search Console `<meta>` token, validated before use).
- No scheduled rebuild: every content change is a commit.
- The maintainer sets Settings → Pages → Source to "GitHub Actions" once.

## Consequences

The site describes `main`, not the latest release. A broken site can reach production only if a
change lands on `main` without passing the `site` job. Moving to a custom domain later changes
every canonical URL and the Search Console property.
