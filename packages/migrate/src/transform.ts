import { appendFileSync } from 'node:fs'
import type { API, FileInfo, Options } from 'jscodeshift'
import { addTodo, createContext, matchSemicolons, parserFor } from './lib/context'
import { createImports } from './lib/imports'
import { parseOnly, type Library } from './lib/libraries'
import { findSources, importedLibraries, isTypeUse, references } from './lib/sources'
import { findTodos, TODO_MESSAGES, type TodoLocation } from './lib/todo'
import { pDebounce } from './passes/p-debounce'
import { pLimit } from './passes/p-limit'
import { pRetry } from './passes/p-retry'
import { pThrottle } from './passes/p-throttle'
import type { Pass } from './passes/pass'

/** The per-library passes, in `--only` order. */
const PASSES: readonly Pass[] = [pRetry, pLimit, pThrottle, pDebounce]

/** One line of the `promisepilotLog` file: what the transform did to one file. */
export interface FileRecord {
  file: string
  /** Libraries with at least one converted construct. */
  converted: Library[]
  /** Source packages (any of the four) the file still loads after the run. */
  imported: Library[]
  /** Every TODO comment in the transformed file. */
  todos: TodoLocation[]
}

/** Options the transform reads, besides jscodeshift's own. */
export interface TransformOptions extends Options {
  /** Comma-separated (or array) subset of the libraries to convert; default: all. */
  only?: string | readonly string[]
  /** Forces a parser for every file (`babel`, `ts`, `tsx`, `flow`); default: by extension. */
  promisepilotParser?: string
  /**
   * A file to append one JSON line per processed file to ({@link FileRecord}): the CLI's summary
   * reads it, because jscodeshift's runner forwards `api.stats` in dry runs only.
   */
  promisepilotLog?: string
}

/**
 * The jscodeshift transform of `@promisepilot/migrate` (ADR 41). Files that load none of the
 * enabled source packages are skipped (`undefined`); an unchanged file is returned as it was.
 * Each TODO is reported through `api.report` and counted through `api.stats`.
 */
export default function transform(
  file: FileInfo,
  api: API,
  options: TransformOptions = {},
): string | undefined {
  const only = parseOnly(options.only)
  const passes = PASSES.filter((p) => only.includes(p.library))
  if (!passes.some((p) => file.source.includes(p.library))) return undefined

  const j = api.jscodeshift.withParser(options.promisepilotParser ?? parserFor(file.path))
  const root = j(file.source)
  const ctx = createContext(j, root, file.source)
  const sources = findSources(
    ctx,
    passes.map((p) => p.library),
  )
  if (!sources.found) return undefined

  const imports = createImports(ctx)
  for (const pass of passes) {
    for (const binding of sources.bindings.filter((b) => b.library === pass.library)) {
      const all = references(ctx, binding)
      const typeUses = all.filter(isTypeUse)
      for (const ref of typeUses) addTodo(ctx, ref, 'type-only')
      pass.convert({ ctx, imports, binding, refs: all.filter((r) => !typeUses.includes(r)) })
      if (all.length && !references(ctx, binding).length) binding.remove()
    }
  }

  const output = ctx.changed
    ? matchSemicolons(
        root.toSource({ quote: ctx.quote == '"' ? 'double' : 'single', wrapColumn: Infinity }),
        file.source,
      )
    : file.source
  const todos = findTodos(output)
  for (const todo of todos) {
    api.report(`line ${todo.line}: ${TODO_MESSAGES[todo.kind]}`)
    api.stats(`TODO ${todo.kind}`)
  }
  if (options.promisepilotLog) {
    const record: FileRecord = {
      file: file.path,
      converted: [...ctx.converted],
      imported: importedLibraries(ctx),
      todos,
    }
    appendFileSync(options.promisepilotLog, `${JSON.stringify(record)}\n`)
  }
  return output
}
