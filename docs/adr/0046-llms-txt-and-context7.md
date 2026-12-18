# 46. Generated `llms.txt`/`llms-full.txt` at the root, not in the package; Context7 claimed by `context7.json`

- Status: accepted
- Date: 2026-12-18
- Design: `docs/design/promo.md` Q32–Q36

## Context

The research (§1.11) recommends `llms.txt` (llmstxt.org) generated like llmmend's
`scripts/llms.mjs`, and claiming the library on Context7 with a `context7.json`. llmmend generates
its files from `docs/api.md` and ships them in its package. promisepilot's only reference is the
root README, which the core's tarball already contains (ADR 28). Context7 requires
`context7.json` at the repository root, and setting `excludeFolders` or `excludeFiles` replaces
its default exclusions.

## Decision

- `scripts/llms.mjs` writes `llms.txt` (index of README API and guide sections, scoped packages,
  optional links) and `llms-full.txt` (root README without badges plus the scoped packages'
  READMEs) at the repository root; `--check` runs in CI's `check` job; the site copies both to its
  root.
- Amended at implementation: `llms.txt` lists every `` ### `promisepilot…` `` heading of the
  README as API (including `promisepilot/testing`, which sits under `## Testing your code`, not
  `## API`) and every `##` section except `API`, `More from nightlightmare` and `License` as a
  guide (so `Testing your code`, `Migrating`, `Comparison` and `Benchmarks` are listed too); a
  section that opens with code and has no prose is summed up by its first code comment. Badge
  lines are dropped from the scoped packages' READMEs in `llms-full.txt` as well as from the root
  README. The subpaths named "not re-exported" in the summary paragraph are read from the API
  sections that say so, not hard-coded.
- They are **not** added to any package's `files`: the README in the tarball carries the same
  text.
- `context7.json` at the root indexes the READMEs, `docs/benchmarks.md` and `GLOSSARY.md`, and
  excludes ADRs, design logs, `spec.md`, tests, fixtures, bench code, `site/`, the llms files,
  `CHANGELOG.md` and `LICENSE`. It carries a short list of `rules` taken from the README. The claim
  fields (`url`, `public_key`) are added by the maintainer from Context7's Claim modal.

## Consequences

A README edit that changes a section the llms files use fails CI until `node scripts/llms.mjs` is
run in the same PR. Design records stay out of assistants' context, so a rejected option is not
offered as API. Changing which docs Context7 indexes is a one-file PR.
