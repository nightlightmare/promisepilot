# Add the "More from nightlightmare" section to the README

Design: `docs/design/promo.md` Q37. No dependencies; can start at once.

## What to build

In the root `README.md`, add a section between `## Benchmarks` and `## License`, wrapped in
markers so the docs site's footer can reuse it (slice 04):

```md
## More from nightlightmare

<!-- more-from:start -->

- [llmmend](https://github.com/nightlightmare/llmmend): repair JSON and parse streams from any LLM provider (TypeScript and Python)
- [frontstash](https://github.com/nightlightmare/frontstash): typed browser storage, CSV and XLSX export that opens correctly in Excel, downloads
- [russkit](https://github.com/nightlightmare/russkit): Russian requisites, amounts in words, plurals, phones and name declension (TypeScript and Python)

<!-- more-from:end -->
```

promisepilot's own line is omitted. English only (the README has no translations). Scoped
package READMEs are not changed.

Release: the root README is copied into the core's tarball at `prepack` (ADR 28), so this ships
with the next core release. No changeset, no version bump.

## Acceptance criteria

- [ ] Section and markers as above, the three lines exactly as given (link text = package name).
- [ ] `pnpm format:check` and `pnpm lint` pass.
- [ ] `pnpm --filter promisepilot compare --check` still passes (the comparison block is untouched).
- [ ] No changeset added.
