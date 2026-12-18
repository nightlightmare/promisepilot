import type { ASTPath } from 'jscodeshift'
import { literalValue, nameOf, propertyKey, type Node } from '../lib/ast'
import { addTodo, parseExpression, type Context } from '../lib/context'
import type { Pass, PassInput } from './pass'

/**
 * `p-debounce` → `debounceAsync` and `dedupe` (design Q49):
 *
 * - `pDebounce(fn, wait)` → `debounceAsync(fn, wait)`; exact when `fn` is an inline function with
 *   fixed parameters, otherwise with a TODO (`fn` now gets an `AbortSignal` as an extra last
 *   argument, ADR 12);
 * - `{ before: true }` → `{ leading: true, trailing: false }`; `{ before: false }` is dropped;
 * - `signal` is dropped with a TODO (abort → `debounced.cancel()`);
 * - `pDebounce.promise(fn)` (or `{ after: false }`) → `dedupe(fn, { key: () => '' })`;
 *   `{ after: true }` stays with a TODO;
 * - anything else (other options, spread or missing arguments, type arguments, the function
 *   passed around) stays with a TODO.
 */
export const pDebounce: Pass = {
  library: 'p-debounce',
  convert(input) {
    for (const ref of input.refs) {
      const done =
        input.binding.imported === 'default' &&
        (convertCall(input, ref) || convertPromise(input, ref))
      if (!done) addTodo(input.ctx, ref, 'debounce-other')
    }
  },
}

/** The options object's `key: boolean-or-expression` entries, or `undefined` if it is not plain. */
function options(node: Node, allowed: readonly string[]): Map<string, Node> | undefined {
  if (node === undefined) return new Map()
  if (node.type !== 'ObjectExpression') return undefined
  const props = new Map<string, Node>()
  for (const prop of node.properties) {
    const key = propertyKey(prop)
    if (key === undefined || !allowed.includes(key)) return undefined
    props.set(key, prop)
  }
  return props
}

/** A boolean option's literal value (`false` when missing), anything else for an expression. */
const flag = (opts: Map<string, Node>, key: string): unknown =>
  opts.has(key) ? literalValue(opts.get(key).value) : false

/** A call's arguments when it has `min`…`max` of them, no spread and no type arguments. */
function plainArguments(call: Node, min: number, max: number): Node[] | undefined {
  const args: Node[] = call.arguments
  const plain =
    args.length >= min &&
    args.length <= max &&
    !args.some((a) => a.type === 'SpreadElement') &&
    !call.typeParameters &&
    !call.typeArguments
  return plain ? args : undefined
}

/** `pDebounce(fn, wait, options?)` with `ref` as the callee. */
function convertCall({ ctx, imports, binding }: PassInput, ref: ASTPath): boolean {
  const call: Node = ref.parent.value
  const args = call.type === 'CallExpression' && ref.name === 'callee' && plainArguments(call, 2, 3)
  const opts = args && options(args[2], ['before', 'signal'])
  const before = opts ? flag(opts, 'before') : undefined
  if (!opts || typeof before !== 'boolean') return false

  const { j } = ctx
  call.callee = j.identifier(imports.use('debounceAsync', binding))
  // `before: true` becomes `leading: true, trailing: false`; `before: false` and `signal` go.
  if (before) call.arguments[2] = parseExpression(ctx, '{ leading: true, trailing: false }')
  else call.arguments = args.slice(0, 2)
  if (opts.has('signal')) addTodo(ctx, ref, 'debounce-signal')
  if (!isExactFunction(ctx, ref.parent.get('arguments', 0))) addTodo(ctx, ref, 'debounce-fn-signal')
  ctx.converted.add('p-debounce')
  return true
}

/** `pDebounce.promise(fn, options?)` with `ref` as the object of the member. */
function convertPromise({ ctx, imports, binding }: PassInput, ref: ASTPath): boolean {
  const member: Node = ref.parent.value
  const call: Node = ref.parent.parent.value
  const args =
    member.type === 'MemberExpression' &&
    ref.name === 'object' &&
    !member.computed &&
    nameOf(member.property) === 'promise' &&
    call.type === 'CallExpression' &&
    call.callee === member &&
    plainArguments(call, 1, 2)
  const opts = args && options(args[1], ['after'])
  const after = opts ? flag(opts, 'after') : undefined
  if (!opts || typeof after !== 'boolean') return false
  if (after) {
    addTodo(ctx, ref, 'debounce-after')
    return true
  }
  call.callee = ctx.j.identifier(imports.use('dedupe', binding))
  call.arguments = [args[0], parseExpression(ctx, `{ key: () => ${ctx.quote}${ctx.quote} }`)]
  ctx.converted.add('p-debounce')
  return true
}

/**
 * `true` for an inline function whose parameters are fixed (no default, optional or rest
 * parameter) and, for a `function`, that reads neither `this` nor `arguments`: the extra signal
 * argument `debounceAsync` passes can then not reach it.
 */
function isExactFunction(ctx: Context, path: ASTPath<Node>): boolean {
  const { j } = ctx
  const fn = path.value
  const arrow = fn.type === 'ArrowFunctionExpression'
  if (!arrow && fn.type !== 'FunctionExpression') return false
  const fixed = fn.params.every(
    (p: Node) =>
      !p.optional &&
      p.type !== 'AssignmentPattern' &&
      p.type !== 'RestElement' &&
      p.name !== 'this',
  )
  if (!fixed || arrow) return fixed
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
