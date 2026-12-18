import type { ASTPath } from 'jscodeshift'
import { literalValue, nameOf, plainArguments, propertyKey, stringOf, type Node } from '../lib/ast'
import { addTodo, parseExpression, readsThisOrArguments, type Context } from '../lib/context'
import { referencesTo } from '../lib/sources'
import type { TodoKind } from '../lib/todo'
import type { Pass, PassInput } from './pass'

/**
 * `p-throttle` → a rate-limited `createLimiter` (design Q48). A throttle converts completely or
 * not at all (Q41):
 *
 * - `const throttle = pThrottle({ limit, interval, strict? })` →
 *   `const throttle = createLimiter({ rate: { limit, interval } })` when every use of `throttle`
 *   is a call `throttle(fn)`, which becomes `throttle.wrap(fn)`: one limiter shares one budget
 *   across every function it wraps, as one throttle did. `strict` is dropped (the summary notes
 *   the window);
 * - inline `pThrottle(opts)(fn)` → `createLimiter({ rate: … }).wrap(fn)`;
 * - `signal`, `onDelay`, `weight`, options that are not a plain literal, a literal `limit` or
 *   `interval` that `createLimiter` rejects, and a throttle used any other way (exported, passed,
 *   bound with `let`) stay with a TODO on the `pThrottle` call;
 * - `.isEnabled`, `.queueSize`, `.abort` on a throttled function bound with `const` get a TODO at
 *   the use, and so does a wrapped `function` that reads its `this`;
 * - any other use of `pThrottle` itself stays with a TODO.
 */
export const pThrottle: Pass = {
  library: 'p-throttle',
  convert(input) {
    for (const ref of input.refs) {
      const isCall =
        input.binding.imported === 'default' &&
        ref.name === 'callee' &&
        ref.parent.value.type === 'CallExpression'
      if (isCall) convertThrottle(input, ref.parent)
      else addTodo(input.ctx, ref, 'throttle-other')
    }
  },
}

const RATE_KEYS = ['limit', 'interval']
const NO_EQUIVALENT = new Set(['signal', 'onDelay', 'weight'])
const KNOWN = new Set([...RATE_KEYS, 'strict', ...NO_EQUIVALENT])
const PROPERTIES = new Set(['isEnabled', 'queueSize', 'abort'])

/**
 * The source of the `rate` properties (`limit`, `interval`) of a plain options literal, or the
 * TODO that keeps the throttle.
 */
function rateOptions(ctx: Context, node: Node): string[] | TodoKind {
  if (node.type !== 'ObjectExpression') return 'throttle-options'
  const keys = node.properties.map(propertyKey)
  if (!keys.every((k: string | undefined) => k && KNOWN.has(k))) return 'throttle-options'
  if (!RATE_KEYS.every((k) => keys.includes(k))) return 'throttle-options'
  if (keys.some((k: string) => NO_EQUIVALENT.has(k))) return 'throttle-no-equivalent'
  if (!node.properties.every(inRange)) return 'throttle-range'
  return node.properties
    .filter((p: Node) => propertyKey(p) !== 'strict')
    .map((p: Node) => ctx.j(p).toSource())
}

/**
 * `false` for a literal `limit` or `interval` that p-throttle accepts but `createLimiter` rejects
 * with a `RangeError` (a `limit` that is not an integer ≥ 1, an `interval` that is not > 0, such
 * as `limit: 0` or `interval: 0`). Values that are not number literals cannot be checked.
 */
function inRange(prop: Node): boolean {
  const value = literalValue(prop.value)
  const key = propertyKey(prop)
  if (typeof value !== 'number' || key === 'strict') return true
  return key === 'limit' ? Number.isInteger(value) && value >= 1 : value > 0
}

/** `pThrottle(opts)` at `create`: converted with every use, or kept with a TODO. */
function convertThrottle({ ctx, imports, binding }: PassInput, create: ASTPath<Node>): void {
  const call = create.value
  const args = plainArguments(call, 1, 1)
  const rate = args ? rateOptions(ctx, args[0]) : 'throttle-options'
  if (typeof rate === 'string') return addTodo(ctx, create, rate)
  const wraps = wrapCalls(ctx, create)
  if (!wraps) return addTodo(ctx, create, 'throttle-escapes')

  const { j } = ctx
  call.callee = j.identifier(imports.use('createLimiter', binding))
  call.arguments = [parseExpression(ctx, `{ rate: { ${rate.join(', ')} } }`)]
  for (const wrap of wraps) {
    wrap.value.callee = j.memberExpression(wrap.value.callee, j.identifier('wrap'))
    const fn = wrap.get('arguments', 0)
    if (fn.value.type === 'FunctionExpression' && readsThisOrArguments(ctx, fn.value, false))
      addTodo(ctx, wrap, 'throttle-this')
    for (const use of constReferences(ctx, wrap, true) ?? []) {
      const member = use.parent.value
      // `save.queueSize` or `save['queueSize']`.
      const property =
        use.name === 'object' ? (member.computed ? stringOf : nameOf)(member.property) : undefined
      if (property && PROPERTIES.has(property)) addTodo(ctx, use, 'throttle-property')
    }
  }
  ctx.changed = true
  ctx.converted.add('p-throttle')
}

/**
 * The calls `throttle(fn)` of the throttle created at `create`: the one call around an inline
 * `pThrottle(opts)(fn)`, or every use of a `const` it initialises. `undefined` when the throttle
 * is used any other way (exported, passed, called with other arguments) or bound otherwise.
 */
function wrapCalls(ctx: Context, create: ASTPath<Node>): ASTPath<Node>[] | undefined {
  if (isWrap(create)) return [create.parent]
  const uses = constReferences(ctx, create)
  return uses?.every(isWrap) ? uses.map((use) => use.parent) : undefined
}

/** `true` when `path` is the callee of a call with one plain argument: `throttle(fn)`. */
const isWrap = (path: ASTPath<Node>): boolean =>
  path.name === 'callee' &&
  path.parent.value.type === 'CallExpression' &&
  plainArguments(path.parent.value, 1, 1) !== undefined

/**
 * The references of the variable that `path` initialises when it is `const name = <path>` (and
 * not exported, unless `exported`); `undefined` otherwise.
 */
function constReferences(
  ctx: Context,
  path: ASTPath<Node>,
  exported = false,
): ASTPath[] | undefined {
  const declarator = path.parent
  const declaration = declarator.parent
  const bound =
    path.name === 'init' &&
    declarator.value.type === 'VariableDeclarator' &&
    declarator.value.id.type === 'Identifier' &&
    declaration.value.kind === 'const' &&
    (exported || declaration.parent.value.type !== 'ExportNamedDeclaration')
  if (!bound) return undefined
  const { id } = declarator.value
  return referencesTo(ctx, id.name, declarator.scope.lookup(id.name), id)
}
