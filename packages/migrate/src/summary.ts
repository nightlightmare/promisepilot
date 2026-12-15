import { LIBRARIES, NOTES } from './lib/libraries'
import { TODO_MESSAGES, type TodoKind } from './lib/todo'
import type { FileRecord } from './transform'

/** File counts as jscodeshift's runner resolves them. */
export interface FileCounts {
  ok: number
  nochange: number
  skip: number
  error: number
}

const plural = (n: number, word: string) => `${n} ${word}${n == 1 ? '' : 's'}`

/**
 * The end-of-run summary (design Q55): file counts, TODOs by kind with `file:line`, source
 * packages still imported, per-library notes and next steps (Q53).
 */
export function summary(counts: FileCounts, records: readonly FileRecord[], dry: boolean): string {
  const lines = [
    '',
    `promisepilot-migrate${dry ? ' (dry run: no file was written)' : ''}`,
    `  Files: ${counts.ok} ${dry ? 'would change' : 'changed'}, ${counts.nochange} unchanged, ` +
      `${counts.skip} skipped (no source package), ${counts.error} failed`,
  ]

  // Workers finish in any order: kinds follow the message table, places are sorted.
  const places = (kind: TodoKind) =>
    records
      .flatMap(({ file, todos }) =>
        todos.filter((t) => t.kind == kind).map((t) => [file, t.line] as const),
      )
      .toSorted(([a, x], [b, y]) => a.localeCompare(b) || x - y)
      .map(([file, line]) => `${file}:${line}`)
  const kinds = (Object.keys(TODO_MESSAGES) as TodoKind[]).map(
    (kind) => [kind, places(kind)] as const,
  )
  const total = kinds.reduce((n, [, at]) => n + at.length, 0)
  lines.push(`  TODOs: ${total}`)
  for (const [kind, at] of kinds.filter(([, found]) => found.length)) {
    lines.push(`    ${kind} (${at.length}): ${TODO_MESSAGES[kind]}`)
    for (const place of at) lines.push(`      ${place}`)
  }

  const converted = LIBRARIES.filter((l) => records.some((r) => r.converted.includes(l)))
  const imported = LIBRARIES.filter((l) => records.some((r) => r.imported.includes(l)))
  // A file that failed may still import a package: only suggest removal after a clean run.
  const removable = counts.error ? [] : converted.filter((l) => !imported.includes(l))
  for (const lib of imported) {
    const files = records.filter((r) => r.imported.includes(lib)).length
    lines.push(`  Still imported: ${lib} (${plural(files, 'file')})`)
  }

  if (converted.length) {
    lines.push('  Notes:')
    for (const lib of converted) lines.push(`    ${lib}: ${NOTES[lib]}`)
  }

  const steps = [
    ...(converted.length ? ['install promisepilot (npm install promisepilot)'] : []),
    ...(removable.length
      ? [`remove ${removable.join(', ')} from package.json: no file imports it any more`]
      : []),
    ...(counts.ok ? ['run your formatter and type checker on the changed files'] : []),
    ...(total
      ? ['resolve the TODO(promisepilot-migrate) comments (see the @promisepilot/migrate README)']
      : []),
  ]
  lines.push(steps.length ? '  Next steps:' : '  Nothing to migrate.')
  steps.forEach((step, i) => lines.push(`    ${i + 1}. ${step[0]!.toUpperCase()}${step.slice(1)}`))
  return `${lines.join('\n')}\n`
}
