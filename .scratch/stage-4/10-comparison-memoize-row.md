# Stage 4: memoize row in the comparison table

Add `p-memoize` vs `memoizeAsync` to the generated comparison once both exist.

Spec: `docs/spec.md` §10 "Stage 4 → Comparison". Decisions: `docs/design/stage-4.md` Q30, Q62,
Q64; ADR 42.

## What to build

- `p-memoize` (9.x) as a devDependency of `packages/promisepilot`.
- `bench/compare/`: a memoize job: size (`import x from 'p-memoize'` vs `import { memoizeAsync }
  from 'promisepilot/cache'`); `AbortSignal` (`p-memoize`: "—"); abort while waiting (two callers
  share a slow call, one aborts: it rejects at once and the other still gets the value); listeners
  left (10 000 calls on one long-lived signal); composition (`latest(memoizeAsync(fn))`: a newer
  call aborts the older caller without cancelling a call another caller still waits for; "—" for
  `p-memoize`).
- Regenerate with `--write`; the README memoize row and the `docs/benchmarks.md` tables update.
- README "Caching async results" links the comparison row.

## Acceptance criteria

- [ ] `compare --check` passes in CI with the new row.
- [ ] The p-memoize scenarios use only its documented API.
- [ ] `pnpm lint` and `pnpm format:check` pass; no changeset.

## Dependencies

Depends on 01 and 09.
