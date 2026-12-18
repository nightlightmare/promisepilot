import { existsSync, statSync } from 'node:fs'

// Just enough Markdown for the docs tooling (scripts/llms.mjs, the docs site in site/): headings
// outside fenced code with GitHub's anchors, badge lines, and link targets outside code, so links
// to README sections and repository files can be generated and checked without a Markdown parser.

/**
 * GitHub's heading anchor for one heading: inline Markdown reduced to its text, lower case,
 * punctuation other than `-` and `_` dropped, spaces to hyphens. Duplicates are numbered by
 * `headings()`, not here.
 *
 * @param {string} text the heading as written, e.g. "`promisepilot/retry`"
 */
export const anchor = (text) =>
  plain(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\-_ ]/gu, '')
    .replace(/ /g, '-')

/** A heading's rendered text: links and images to their text, code and emphasis markers dropped. */
export const plain = (text) =>
  text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/`/g, '')
    .replace(/(\*\*|__|\*|\b_|_\b)/g, '')
    .trim()

/**
 * The ATX headings of a Markdown text, skipping fenced code, with GitHub's anchors (a repeated
 * anchor gets `-1`, `-2`, … in document order).
 *
 * @param {string} text
 * @returns {{ level: number, text: string, anchor: string, line: number }[]} `line` is 1-based
 */
export function headings(text) {
  const result = []
  const seen = new Map()
  let fence
  text.split(/\r?\n/).forEach((line, i) => {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1]
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length && isClose(line))
        fence = undefined
      return
    }
    if (marker) {
      fence = marker
      return
    }
    const heading = line.match(/^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/)
    if (!heading) return
    const base = anchor(heading[2])
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    result.push({
      level: heading[1].length,
      text: heading[2].trim(),
      anchor: count ? `${base}-${count}` : base,
      line: i + 1,
    })
  })
  return result
}

const isClose = (line) => /^ {0,3}(`{3,}|~{3,})\s*$/.test(line)

/** Drops the badge lines (`[![alt](image)](link)`) and the blank line after them. */
export const stripBadges = (text) =>
  text.replace(/^(?:\[!\[[^\]\n]*\]\([^)\n]*\)\]\([^)\n]*\)[ \t]*\n)+(?:[ \t]*\n)?/gm, '')

/** Whether a link target has a scheme (`https:`, `mailto:`) or is protocol-relative. */
export const external = (target) => /^[a-z][a-z\d+.-]*:/i.test(target) || target.startsWith('//')

/**
 * Replaces the target of every inline link and image (`[text](target)`) outside fenced and inline
 * code with `fn(target)`.
 *
 * @param {string} text Markdown
 * @param {(target: string) => string} fn
 */
export function mapLinks(text, fn) {
  let fence
  return text
    .split('\n')
    .map((line) => {
      const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1]
      if (fence) {
        if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = undefined
        return line
      }
      if (marker) {
        fence = marker
        return line
      }
      return line
        .split(/(`+[^`]*`+)/)
        .map((part, i) =>
          i % 2 ? part : part.replace(/(\]\()([^)\s]+)(\))/g, (_, o, t, c) => `${o}${fn(t)}${c}`),
        )
        .join('')
    })
    .join('\n')
}

/**
 * Resolves a relative link target against a Markdown file's folder in the repository at `root`.
 * Throws when the path is outside the repository or does not exist.
 *
 * @param {URL} root the repository root (a `file:` URL ending in `/`)
 * @param {string} dir the Markdown file's folder relative to `root` (`''` for the root)
 * @param {string} target e.g. `./docs/benchmarks.md#comparison`
 * @returns {{ path: string, kind: 'blob' | 'tree', hash: string }} `path` relative to `root`
 */
export function repoPath(root, dir, target) {
  const at = target.indexOf('#')
  const [link, hash] = at === -1 ? [target, ''] : [target.slice(0, at), target.slice(at)]
  const resolved = new URL(link, new URL(dir ? `${dir}/` : '', root))
  if (!resolved.href.startsWith(root.href) || !existsSync(resolved))
    throw new Error(`${dir || '.'}: link to a missing path: ${target}`)
  const path = decodeURIComponent(resolved.href.slice(root.href.length)).replace(/\/$/, '')
  return { path, kind: statSync(resolved).isDirectory() ? 'tree' : 'blob', hash }
}
