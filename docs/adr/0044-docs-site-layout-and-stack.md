# 44. A docs site in `site/`, outside the workspace, built with Vite from the repository's docs

- Status: accepted
- Date: 2026-12-18
- Design: `docs/design/promo.md` Q3–Q15, Q24

## Context

Promotion needs a docs site (research `packages-portfolio/docs/research/promotion.md` §1.10, §5)
with two interactive demos, a comparison page, a benchmarks page and a migration page. Stage-3 Q71
and stage-4 Q2 keep the demo outside the pnpm workspace. llmmend already has a site in `site/`
built by Vite from generated static pages with vanilla TypeScript. The comparison is generated
and CI-checked (ADR 42); the codemod's examples are tested fixtures (ADR 41).

## Decision

- **Place**: `site/` at the repository root, not a workspace package (`pnpm-workspace.yaml` stays
  `packages/*`); its scripts (`site:dev`, `site:build`, `site:test`, `site:e2e`) and its
  devDependencies (`vite`, `marked`, `shiki`, `@playwright/test`, `@axe-core/playwright`) are in
  the root `package.json`. `pnpm -r`, changesets and `scripts/release.mjs` never see it.
- **Stack**: Vite multi-page build; `site/pages.mjs` writes static HTML per page; Markdown is
  rendered and code highlighted at build time; demos are vanilla TypeScript. promisepilot is
  aliased to `packages/promisepilot/src`, so the demos run the commit's code; the footer names the
  commit and the latest released version.
- **Content is derived, not copied**: README sections by heading, the `comparison` and
  `more-from` marker blocks, `docs/benchmarks.md`, package READMEs and codemod fixtures are read at
  build time; a missing heading, marker, fixture or linked repository path fails the build.
  Hand-written text is limited to page intros and demo explanations.
- **Demos run the code they show**: each demo module's setup is in a `// #region snippet` region
  that the build extracts into the page (`snippet()` in `site/content.mjs`); a module without one
  fails the build. Amended at implementation of the fetch demo: hedging events come from
  `createFetch`'s `onEvent` (one fetch operation per hedge attempt, the loser ends `aborted`),
  because `observeHedge` observes `hedge`, not `hedged` with a percentile delay; the flaky
  server can also fail with a network error (`TypeError`). No library API changed.
- **English only**, no analytics, no third-party requests, WCAG 2.2 AA checked with axe in an
  end-to-end test.

## Consequences

Renaming a README heading or a fixture the site uses fails CI in that PR. The root gains
build-time devDependencies that no published package sees. The site may describe features merged
but not yet released, as the README on GitHub does; the footer shows the npm version to make
that visible. Moving the site into the workspace later would need release tooling to skip a
private package.
