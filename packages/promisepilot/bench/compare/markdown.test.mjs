import { describe, expect, it } from 'vitest'
import { END, START, formatSize, replaceBlock, staleFiles, table } from './markdown.mjs'

const doc = (inner) => `# Title\n\nBefore.\n\n${START}\n${inner}\n${END}\n\nAfter.\n`

describe('replaceBlock', () => {
  it('replaces only what is between the markers', () => {
    expect(replaceBlock(doc('old'), 'new')).toBe(doc('new'))
  })

  it('is idempotent', () => {
    const once = replaceBlock(doc('old'), 'new\n\nlines')
    expect(replaceBlock(once, 'new\n\nlines')).toBe(once)
  })

  it('throws when a marker is missing or repeated', () => {
    expect(() => replaceBlock('no markers', 'x')).toThrow(/markers/)
    expect(() => replaceBlock(`${START}\n${END}\n${START}\n${END}`, 'x')).toThrow(/markers/)
    expect(() => replaceBlock(`${END}\n${START}`, 'x')).toThrow(/markers/)
  })
})

describe('staleFiles', () => {
  const files = [
    { path: 'README.md', text: doc('table'), block: 'table' },
    { path: 'docs/benchmarks.md', text: doc('details'), block: 'details' },
  ]

  it('is empty when every block is up to date', () => {
    expect(staleFiles(files)).toEqual([])
  })

  it('reports a file after any manual edit inside its markers', () => {
    const edited = files.map((f, i) => (i === 1 ? { ...f, text: doc('details, edited') } : f))
    expect(staleFiles(edited)).toEqual(['docs/benchmarks.md'])
  })

  it('reports a file whose block was removed', () => {
    const edited = files.map((f, i) => (i === 0 ? { ...f, text: doc('') } : f))
    expect(staleFiles(edited)).toEqual(['README.md'])
  })

  it('ignores edits outside the markers', () => {
    const edited = files.map((f) => ({ ...f, text: `${f.text}\nMore prose.\n` }))
    expect(staleFiles(edited)).toEqual([])
  })
})

describe('table', () => {
  it('renders a padded Markdown table with alignment', () => {
    expect(
      table(
        ['A', 'Bee', 'C'],
        ['left', 'right', 'center'],
        [
          ['x', '1', 'mid'],
          ['long ✓', '22', ''],
        ],
      ),
    ).toBe(
      [
        '| A      | Bee |  C  |',
        '| ------ | --: | :-: |',
        '| x      |   1 | mid |',
        '| long ✓ |  22 |     |',
      ].join('\n'),
    )
  })
})

describe('formatSize', () => {
  it('prints kB (1000 bytes, like size-limit) with two decimals', () => {
    expect(formatSize(1213)).toBe('1.21 kB')
    expect(formatSize(798)).toBe('0.80 kB')
    expect(formatSize(14_611)).toBe('14.61 kB')
  })
})
