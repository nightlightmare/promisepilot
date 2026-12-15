// Markdown helpers of the comparison: tables, and the generated blocks between markers in
// README.md and docs/benchmarks.md (ADR 42).

export const START = '<!-- comparison:start -->'
export const END = '<!-- comparison:end -->'

const count = (text, marker) => text.split(marker).length - 1

/** Returns `text` with everything between the markers replaced by `block`. */
export function replaceBlock(text, block) {
  const start = text.indexOf(START)
  const end = text.indexOf(END)
  if (count(text, START) !== 1 || count(text, END) !== 1 || end < start) {
    throw new Error(`expected one ${START} … ${END} pair of markers`)
  }
  return `${text.slice(0, start + START.length)}\n${block}\n${text.slice(end)}`
}

/** Paths of the files whose generated block differs from `block`. */
export function staleFiles(files) {
  return files.filter((f) => replaceBlock(f.text, f.block) !== f.text).map((f) => f.path)
}

const pad = (cell, width, align) => {
  const gap = width - [...cell].length
  if (align === 'right') return ' '.repeat(gap) + cell
  if (align === 'center') {
    const left = Math.floor(gap / 2)
    return ' '.repeat(left) + cell + ' '.repeat(gap - left)
  }
  return cell + ' '.repeat(gap)
}

const rule = (width, align) =>
  align === 'right'
    ? `${'-'.repeat(width - 1)}:`
    : align === 'center'
      ? `:${'-'.repeat(width - 2)}:`
      : '-'.repeat(width)

/**
 * A Markdown table, padded the way the repository's formatter (oxfmt) pads it, so a generated
 * block passes `format:check` as is. `aligns` holds 'left', 'right' or 'center' per column.
 */
export function table(headers, aligns, rows) {
  const widths = headers.map((h, i) =>
    Math.max(3, [...h].length, ...rows.map((r) => [...r[i]].length)),
  )
  const line = (cells) => `| ${cells.join(' | ')} |`
  return [
    line(headers.map((h, i) => pad(h, widths[i], aligns[i]))),
    line(widths.map((w, i) => rule(w, aligns[i]))),
    ...rows.map((r) => line(r.map((c, i) => pad(c, widths[i], aligns[i])))),
  ].join('\n')
}

/** Bytes as kB with two decimals; 1 kB = 1000 bytes, as in size-limit. */
export const formatSize = (bytes) => `${(bytes / 1000).toFixed(2)} kB`
