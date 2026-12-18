# Interactive "stale debounce" demo: a timer-only debounce vs debounceAsync and latest

Design: `docs/design/promo.md` Q16–Q19, Q22–Q24, Q28. Depends on 04.

## What to build

Page `/demos/stale-debounce/`, title "Debounced search showing stale results: an interactive
demo"; description: type into two search boxes and watch an older response overwrite a newer one,
then the same search with `debounceAsync`.

- **Mock search API** (`site/src/demos/stale-debounce/api.ts`): `search(query, signal)` resolves
  after a latency that is a pure function of `(query, seed)` (seeded PRNG such as mulberry32 plus a
  rule that makes shorter queries slower, so the race is guaranteed in the replay); rejects with
  `signal.reason` when aborted and records `sent`/`aborted`/`answered` events. No network.
- **Left: timer-only debounce** (`naive.ts`): a ten-line debounce that only delays the call, shown
  in full on the page; each response is rendered when it arrives. Label: "A debounce that only
  delays calls". No claim about any named library (Q18).
- **Right: promisepilot** (`fixed.ts`): `debounceAsync(search, 300)` with a toggle to
  `latest(search)` plus the same timer; renders only results for the current input; superseded
  requests show as aborted.
- Each side: labelled input, the rendered result list, a text badge "Stale: results for
  "`<query>`", input is "`<input>`"" when they differ, and a timeline of request events.
- **Replay** button types `promise` into both boxes with a fixed rhythm; **Reset**; a speed
  selector (1×, 0.25×); free typing works too.
- The code shown for each side is extracted from the module's `// #region snippet` …
  `// #endregion snippet` region at build time (shared helper in `site/content.mjs`; add it here
  if 08 has not).
- Under the demo: one paragraph on why (abort on supersede, every caller of a burst gets the last
  result: from the README's `## Async debounce that understands promises` and `## Only the latest
  result` via `section`) and the README's `### In React` section.
- Accessibility: results and timeline in `aria-live="polite"` regions, timeline updates batched
  (at most one announcement per 500 ms), badge is text, animations off under
  `prefers-reduced-motion`, all controls keyboard-operable.

## Acceptance criteria

- [ ] Unit tests with `createManualClock` (passed through the `clock` options; the naive debounce
      takes the same clock): after the replay schedule the naive side shows a stale result and
      the `debounceAsync` side and the `latest` side never do at any step; superseded requests on
      the right are aborted (their signals' `aborted` is true); the API's latency is deterministic
      for a seed.
- [ ] Unit test: each demo module has a snippet region, and the page shows exactly that text.
- [ ] e2e: Replay at the fastest speed ends with the "Stale" badge on the left only; axe clean;
      no request leaves the origin; keyboard-only run (Tab to Replay, Enter) works.
- [ ] Linked from the home page and nav; `index.md` alternate exists.
- [ ] No library code changed; no changeset.
