import type { ASTPath, Collection, JSCodeshift } from 'jscodeshift'
import type { Node } from './ast'
import type { Library } from './libraries'
import { todoText, type TodoKind } from './todo'

/** What a pass works with: the parsed file and the shared helpers' state. */
export interface Context {
  j: JSCodeshift
  root: Collection
  /** Set by every helper that edits the tree; an unchanged file is returned as it was. */
  changed: boolean
  /** Libraries with at least one converted construct in this file (for the summary's notes). */
  converted: Set<Library>
  /** The quote character of the file's string literals (design Q56). */
  quote: "'" | '"'
}

export function createContext(j: JSCodeshift, root: Collection, source: string): Context {
  const quote = /(?:\bfrom\s*|\brequire\s*\(\s*|^\s*import\s*)(['"])/m.exec(source)?.[1] ?? "'"
  return { j, root, changed: false, converted: new Set(), quote: quote as Context['quote'] }
}

/**
 * The first statement of `code`, parsed with the file's parser. Recast prints a parsed node as it
 * was written, so new code keeps a compact layout (a built object would span several lines).
 */
export const parseStatement = (ctx: Context, code: string): Node =>
  ctx.j(code).get().value.program.body[0]

/** An expression parsed from `code` (see {@link parseStatement}). */
export const parseExpression = (ctx: Context, code: string): Node =>
  parseStatement(ctx, `_(${code})`).expression.arguments[0]

/** The closest enclosing statement that sits in a statement list (where a comment line can go). */
export function statementOf(ctx: Context, path: ASTPath): ASTPath {
  let p = path
  while (!(Array.isArray(p.parentPath.value) && ctx.j.Statement.check(p.value))) p = p.parentPath
  return p
}

/**
 * Puts the TODO line comment of `kind` above the statement containing `path`, unless that
 * statement already has it (so a second run adds nothing, design Q43).
 */
export function addTodo(ctx: Context, path: ASTPath, kind: TodoKind): void {
  const node: Node = statementOf(ctx, path).value
  const text = todoText(kind)
  const comments: { value: string; leading?: boolean }[] = (node.comments ??= [])
  if (comments.some((c) => c.leading && c.value.trim() === text.trim())) return
  comments.push(ctx.j.commentLine(text, true, false))
  ctx.changed = true
}

/**
 * Removes a statement from its list. Its leading comments (a file header above the first import,
 * say) move to the statement that follows it.
 */
export function removeStatement(ctx: Context, path: ASTPath<Node>): void {
  const list: unknown[] = path.parentPath.value
  const next = list[(path.name as number) + 1] as { comments?: unknown[] } | undefined
  const leading = (path.value.comments ?? []).filter((c: { leading: boolean }) => c.leading)
  if (next && leading.length) next.comments = [...leading, ...(next.comments ?? [])]
  path.prune()
  ctx.changed = true
}

/** The parser for a file (design Q52): `ts`/`tsx` by extension, `babel` for everything else. */
export function parserFor(path: string): 'babel' | 'ts' | 'tsx' {
  if (/\.tsx$/i.test(path)) return 'tsx'
  return /\.[cm]?ts$/i.test(path) ? 'ts' : 'babel'
}

/**
 * Recast ends every statement it prints with `;`. A file written without semicolons (no line of
 * it ends with one) gets none added, so a reprinted line keeps the file's style.
 */
export const matchSemicolons = (output: string, source: string): string =>
  /;[ \t]*$/m.test(source) ? output : output.replace(/;([ \t]*)$/gm, '$1')

/**
 * `true` when a `function` (expression, declaration or method) `fn` reads its own `this` or (with
 * `args`) `arguments`, also from nested arrows. An arrow function has neither of its own: `false`.
 */
export function readsThisOrArguments(ctx: Context, fn: Node, args = true): boolean {
  const { j } = ctx
  if (fn.type === 'ArrowFunctionExpression') return false
  const own = (use: ASTPath) => {
    let p = use.parent
    while (p.value.type === 'ArrowFunctionExpression' || !j.Function.check(p.value)) p = p.parent
    return p.value === fn
  }
  const body = j(fn)
  return (
    body.find(j.ThisExpression).some(own) ||
    (args && body.find(j.Identifier, { name: 'arguments' }).some(own))
  )
}
