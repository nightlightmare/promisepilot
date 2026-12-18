// Just enough Markdown for the docs tooling (scripts/llms.mjs, the docs site in site/): headings
// outside fenced code, and GitHub's heading anchors, so links to README sections can be generated
// and checked without a Markdown parser.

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
