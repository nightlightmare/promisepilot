import type { ASTPath } from 'jscodeshift'
import type { Node } from './ast'
import type { Context } from './context'

/** A call's arguments when it has `min`…`max` of them, no spread and no type arguments. */
export function plainArguments(call: Node, min: number, max: number): Node[] | undefined {
  const args: Node[] = call.arguments
  const plain =
    args.length >= min &&
    args.length <= max &&
    !args.some((a) => a.type === 'SpreadElement') &&
    !call.typeParameters &&
    !call.typeArguments
  return plain ? args : undefined
}

export const isFunction = (node: Node): boolean =>
  node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression'

/**
 * `true` for an inline function (or a function declaration) whose parameters are fixed (no default, optional or rest
 * parameter) and, for a `function`, that reads neither `this` nor `arguments`: an extra argument
 * (the `AbortSignal` promisepilot passes) can then not reach it.
 */
export function isExactFunction(ctx: Context, path: ASTPath<Node>): boolean {
  const { j } = ctx
  const fn = path.value
  if (!isFunction(fn) && fn.type !== 'FunctionDeclaration') return false
  const fixed = fn.params.every(
    (p: Node) =>
      !p.optional &&
      p.type !== 'AssignmentPattern' &&
      p.type !== 'RestElement' &&
      p.name !== 'this',
  )
  if (!fixed || fn.type === 'ArrowFunctionExpression') return fixed
  // `this` and `arguments` inside nested arrows still belong to `fn`.
  const own = (use: ASTPath) => {
    let p = use.parent
    while (p.value.type === 'ArrowFunctionExpression' || !j.Function.check(p.value)) p = p.parent
    return p.value === fn
  }
  const body = j(path)
  return (
    !body.find(j.ThisExpression).some(own) &&
    !body.find(j.Identifier, { name: 'arguments' }).some(own)
  )
}

/** Pattern nodes an assignment target can be nested in (`[a, { b: c = 1 }] = …`). */
const PATTERNS = new Set([
  'ArrayPattern',
  'ObjectPattern',
  'ObjectProperty',
  'Property',
  'AssignmentPattern',
  'RestElement',
])

/** `true` when the expression at `path` is written: assigned (also through a pattern) or updated. */
export function isWrite(path: ASTPath<Node>): boolean {
  let p = path
  while (PATTERNS.has(p.parent.value.type) && p.name !== 'key' && p.name !== 'right') p = p.parent
  const parent = p.parent.value
  return (
    parent.type === 'UpdateExpression' ||
    (p.name === 'left' &&
      (parent.type === 'AssignmentExpression' ||
        parent.type === 'ForInStatement' ||
        parent.type === 'ForOfStatement'))
  )
}

/**
 * `true` when evaluating the expression at `path` later gives the same value as now: a literal,
 * `this`, an inline function, or a variable that is declared once and never written. Anything
 * else (a member, a call, a spread, `arguments`) may change in between.
 */
export function isStable(ctx: Context, path: ASTPath<Node>): boolean {
  const { j } = ctx
  const node = path.value
  if (node.type === 'TemplateLiteral') return !node.expressions.length
  if (node.type.endsWith('Literal') || node.type === 'ThisExpression' || isFunction(node))
    return true
  if (node.type !== 'Identifier' || node.name === 'arguments') return false
  const { name } = node
  const scope = path.scope.lookup(name)
  if (scope && scope.getBindings()[name].length > 1) return false
  return !ctx.root
    .find(j.Identifier, { name })
    .some((p: ASTPath<Node>) => isWrite(p) && p.scope.lookup(name) === scope)
}

const suspend = (node: Node) => node.type === 'AwaitExpression' || node.type === 'YieldExpression'

/**
 * `true` when the expression at `path` contains an `await` or `yield` of the enclosing function
 * (not of a function nested in it): moved into a new arrow, it would no longer parse.
 */
export function suspends(ctx: Context, path: ASTPath<Node>): boolean {
  const { j } = ctx
  const own = (use: ASTPath<Node>) => {
    let p = use.parent
    while (p.value !== path.value && !j.Function.check(p.value)) p = p.parent
    return !j.Function.check(p.value)
  }
  // `find` looks at descendants only.
  return suspend(path.value) || j(path).find(j.Node, suspend).some(own)
}
