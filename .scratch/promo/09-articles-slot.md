# Articles slot on the docs site (rendering only, no content)

Design: `docs/design/promo.md` Q14. Depends on 04.

## What to build

- `site/content/articles/<slug>.md` with front matter `title`, `description`, `date`
  (YYYY-MM-DD), optional `updated`, becomes `/articles/<slug>/` with `<link rel="canonical">` to
  itself, an `index.md` alternate, a `<time>` element, and an entry in `sitemap.xml`.
- `/articles/` lists them newest first; the home page shows the latest three; both are omitted
  while there are none.
- Front matter parsed by a few lines of code (no YAML dependency): `key: value` lines between
  `---` fences; unknown keys or a bad date fail the build.
- Content: **none**. Articles are written by the maintainer by hand; do not draft, outline or
  stub any article. Tests use fixtures under `site/test/fixtures/articles/`.
- `site/README.md`: how to add an article and that cross-posts should set their canonical URL to
  the site page.

## Acceptance criteria

- [ ] Unit tests on fixture articles: page path, canonical URL, sitemap entry, sort order, front
      matter errors (missing title, bad date, unknown key).
- [ ] With an empty `site/content/articles/`, no articles page, nav entry or home section is built
      (test).
- [ ] e2e unchanged and green.
- [ ] No article text committed; no changeset.
