# 41. @promisepilot/migrate: exact rewrites or a TODO, on jscodeshift's runner

- Status: accepted
- Date: 2026-12-15
- Amends: spec §8 (the "no runtime `dependencies`" rule for scoped packages)
- Design: `docs/design/stage-4.md` Q38–Q61

## Context

Spec §10 asks for a codemod on jscodeshift, `npx @promisepilot/migrate` (bin
`promisepilot-migrate`, `packages/migrate`), that moves `p-retry`, `p-limit`, `p-throttle` and
`p-debounce` code to promisepilot. The libraries differ from promisepilot in defaults
(`p-retry`: 10 retries from 1 s without jitter; promisepilot: 3 from 200 ms with full jitter), in
callback shapes (which also changed between `p-retry` majors), in signal handling
(`debounceAsync` passes an `AbortSignal` as an extra last argument) and in object shapes (a
`p-limit` limiter is a function, a promisepilot limiter is an object). Spec §8 says scoped
packages have no runtime dependencies.

## Decision

- **Exact or TODO.** A construct is rewritten only when the result behaves the same; otherwise
  it is left as it was with a one-line `// TODO(promisepilot-migrate): …` comment from a fixed,
  documented table. A binding (a `pLimit()` limiter, a `pThrottle()` throttle) is converted
  completely or not at all. Defaults that differ are written out explicitly
  (`retry(fn, { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })`), so the
  migrated program behaves as before; differences that apply to every call (`RetryError`, the
  `TypeError` rule, the sliding window, a newer debounced invocation aborting the older one) are
  printed once in the summary, not as a TODO at every call. Version-dependent forms are rewritten
  only when their syntax proves the version. Running the codemod twice changes nothing more.
- **jscodeshift is a runtime dependency** (`^17.4.1`, the only one). The "no runtime
  dependencies" rule applies to libraries an app imports; the codemod is a command run once and
  never bundled. Bundling is impossible (the runner forks workers that `require` the transform by
  path) and a peer dependency would break `npx`.
- **The CLI calls jscodeshift's documented JS API** `require('jscodeshift/src/Runner').run(…)`
  with the built CommonJS transform, `babel: false`, and its own flags parsed with
  `node:util` `parseArgs`. The transform picks the parser per file by extension (`ts`, `tsx`,
  `babel`) unless one is forced. The CLI refuses to write on a dirty git tree without `--force`,
  never edits `package.json`, and exits `1` only when a file fails (TODOs do not fail a run).
- **Imports** go to the root `'promisepilot'`, in the file's own module system, merged with an
  existing import and aliased on a name clash; references are found through scope analysis.
- **Package**: Node ≥ 20 only; exports the bin and `./transform`; no size budget; released by
  `scripts/release.mjs` like every scoped package, starting at `0.0.0` with a minor changeset;
  the maintainer publishes `0.0.0` by hand and adds the trusted publisher.

## Consequences

Users get either code that behaves as before or a TODO pointing at the difference, never a
silent behaviour change; the cost is noisier output (explicit old defaults) and more TODOs on
unusual code. `npx @promisepilot/migrate` downloads jscodeshift and Babel (tens of MB) once. A
jscodeshift major that moves `src/Runner` needs a CLI change; the dependency range is pinned to
one major.
