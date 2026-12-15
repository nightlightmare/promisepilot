import type { ASTPath } from 'jscodeshift'
import { literalValue, nameOf, propertyKey, type Node } from '../lib/ast'
import { addTodo, parseExpression, type Context } from '../lib/context'
import { isExactFunction, isFunction, isStable, isWrite, plainArguments } from '../lib/functions'
import { references } from '../lib/sources'
import type { Pass, PassInput } from './pass'

/**
 * `p-limit` → `createLimiter` (design Q47). A `pLimit()` limiter converts completely or not at
 * all (ADR 41): every use is classified first, and one use without an exact rewrite keeps the
 * whole binding with a TODO on its creation.
 *
 * - `pLimit(n)` / `pLimit({ concurrency: n, rejectOnClear })` → `createLimiter({ concurrency: n })`;
 * - `limit(fn)`, `fn` an inline function without parameters → `limit.run(fn)`; any other
 *   `limit(fn, ...args)` → `limit.run(() => fn(...args))`, with a TODO when `fn` or an argument
 *   may change before the task starts;
 * - `activeCount` → `pending`, `pendingCount` → `size`, `clearQueue()` → `clear()` (a TODO
 *   unless `rejectOnClear: true`), `concurrency = n` → `setConcurrency(n)`;
 * - `limit.map(items, mapper)` → `Promise.all(Array.from(items, (item, index) => limit.run(() =>
 *   mapper(item, index))))`;
 * - `limitFunction(fn, options)` → `createLimiter(options).wrap(fn)`, a TODO on `.clearQueue`;
 * - `pLimit(n)(fn, ...args)` → `createLimiter({ concurrency: n }).run(…)`.
 */
export const pLimit: Pass = {
  library: 'p-limit',
  convert(input) {
    for (const ref of input.refs) {
      const { imported } = input.binding
      const done =
        imported === 'default'
          ? convertLimiter(input, ref)
          : imported === 'limitFunction' && convertLimitFunction(input, ref)
      if (!done) addTodo(input.ctx, ref, 'limit-other')
    }
  },
}

/** A planned rewrite; it runs only once every use of the binding has one. */
type Edit = () => void

interface LimiterOptions {
  /** `true` when `rejectOnClear: true` was set: `clear()` rejects as `clearQueue()` did. */
  rejects: boolean
  /** Turns the argument into `createLimiter`'s options (`rejectOnClear` dropped) and returns it. */
  build(): Node
}

/** `n` or `{ concurrency: n, rejectOnClear? }` as `createLimiter` options, or `undefined`. */
function limiterOptions(ctx: Context, arg: Node): LimiterOptions | undefined {
  if (arg.type !== 'ObjectExpression') {
    // Any other expression is the concurrency. An options object held in a variable makes
    // `createLimiter` throw a RangeError at once: loud, never silent.
    return {
      rejects: false,
      build() {
        const object = parseExpression(ctx, '{ concurrency: _ }')
        object.properties[0].value = arg
        return object
      },
    }
  }
  const keys: unknown[] = arg.properties.map(propertyKey)
  const known = keys.every((k) => k === 'concurrency' || k === 'rejectOnClear')
  if (!known || !keys.includes('concurrency')) return undefined
  const reject = arg.properties[keys.indexOf('rejectOnClear')]
  return {
    rejects: literalValue(reject?.value) === true,
    build() {
      arg.properties = arg.properties.filter((p: Node) => p !== reject)
      return arg
    },
  }
}

/** One reference of the `pLimit` import. */
function convertLimiter({ ctx, imports, binding }: PassInput, ref: ASTPath): boolean {
  const { j } = ctx
  const call: Node = ref.parent.value
  const args = call.type === 'CallExpression' && ref.name === 'callee' && plainArguments(call, 1, 1)
  const opts = args && limiterOptions(ctx, args[0])
  if (!opts) return false

  const created = ref.parent
  const parent = created.parent.value
  const edits =
    parent.type === 'CallExpression' && created.name === 'callee'
      ? [callEdit(ctx, created.parent)]
      : parent.type === 'VariableDeclarator' &&
          created.name === 'init' &&
          parent.id.type === 'Identifier' &&
          !parent.id.typeAnnotation &&
          created.parent.parent.parent.value.type !== 'ExportNamedDeclaration'
        ? limiterUses(ctx, created.parent, opts.rejects)
        : undefined
  if (!edits || edits.includes(undefined)) return false

  call.callee = j.identifier(imports.use('createLimiter', binding))
  call.arguments = [opts.build()]
  for (const edit of edits) edit!()
  ctx.converted.add('p-limit')
  return true
}

/**
 * The rewrites of every use of the limiter declared at `declarator`, or `undefined` when one use
 * has none (or the name is declared twice in its scope, which scope analysis cannot tell apart).
 */
function limiterUses(
  ctx: Context,
  declarator: ASTPath<Node>,
  rejects: boolean,
): (Edit | undefined)[] | undefined {
  const id = declarator.value.id
  if (declarator.scope.getBindings()[id.name].length > 1) return undefined
  return references(ctx, { local: id.name, id, statement: declarator }).map((use) =>
    useEdit(ctx, use, rejects),
  )
}

const RENAMES: Record<string, string> = { activeCount: 'pending', pendingCount: 'size' }

/** The rewrite of one use of a limiter variable, or `undefined`. */
function useEdit(ctx: Context, use: ASTPath<Node>, rejects: boolean): Edit | undefined {
  const { j } = ctx
  const parent = use.parent.value
  if (parent.type === 'CallExpression' && use.name === 'callee') return callEdit(ctx, use.parent)
  if (parent.type !== 'MemberExpression' || use.name !== 'object' || parent.computed)
    return undefined

  const member = use.parent
  const up = member.parent.value
  const called = up.type === 'CallExpression' && member.name === 'callee'
  const property = nameOf(parent.property)
  if (property === 'concurrency' && isWrite(member)) {
    const statement = member.parent.parent
    if (up.operator !== '=' || statement.value.type !== 'ExpressionStatement') return undefined
    return () => {
      statement.value.expression = j.callExpression(
        j.memberExpression(use.value, j.identifier('setConcurrency')),
        [up.right],
      )
    }
  }
  if (property === 'concurrency' && !called) return () => {}
  if (property in RENAMES && !isWrite(member) && !called)
    return () => {
      parent.property = j.identifier(RENAMES[property!]!)
    }
  if (property === 'clearQueue' && called && plainArguments(up, 0, 0))
    return () => {
      parent.property = j.identifier('clear')
      if (!rejects) addTodo(ctx, use, 'limit-clear')
    }
  if (property === 'map' && called && plainArguments(up, 2, 2)) return mapEdit(ctx, member.parent)
  return undefined
}

/**
 * `limiter(fn, ...args)` at `path` → `limiter.run(fn)` for an inline function without
 * parameters, else `limiter.run(() => fn(...args))`. The arrow reads `fn` and `args` when the
 * task starts, not when it is queued: a TODO says so unless they cannot change in between.
 */
function callEdit(ctx: Context, path: ASTPath<Node>): Edit | undefined {
  const { j } = ctx
  const call = path.value
  const [fn] = call.arguments
  if (!fn || fn.type === 'SpreadElement' || call.typeParameters || call.typeArguments)
    return undefined
  return () => {
    const fnPath = path.get('arguments', 0)
    const rest: Node[] = call.arguments.slice(1)
    call.callee = j.memberExpression(call.callee, j.identifier('run'))
    if (!rest.length && isExactFunction(ctx, fnPath) && !fn.params.length) return
    const stable = call.arguments.every((_: Node, i: number) =>
      isStable(ctx, path.get('arguments', i)),
    )
    call.arguments = [j.arrowFunctionExpression([], j.callExpression(callee(ctx, fn), rest))]
    if (!stable) addTodo(ctx, path, 'limit-deferred')
  }
}

/** `fn` in callee position: an inline function (or anything unusual) gets parentheses. */
const callee = (ctx: Context, fn: Node): Node =>
  fn.type === 'Identifier' || fn.type === 'MemberExpression' ? fn : ctx.j.parenthesizedExpression(fn)

/** `true` for `a`, `this`, `a.b.c` (no computed or optional member). */
const isChain = (node: Node): boolean =>
  node.type === 'Identifier' ||
  node.type === 'ThisExpression' ||
  (node.type === 'MemberExpression' && !node.computed && isChain(node.object))

/**
 * `limit.map(items, mapper)` at `path` → `Promise.all(Array.from(items, (item, index) =>
 * limit.run(() => mapper(item, index))))`, p-limit's own `map`. The parameter names avoid every
 * name `mapper` and the limiter use.
 */
function mapEdit(ctx: Context, path: ASTPath<Node>): Edit | undefined {
  const call = path.value
  const [items, mapper] = call.arguments
  const shadowed = ['Promise', 'Array'].some((name) => path.scope.lookup(name))
  if (shadowed || !(isChain(mapper) || isFunction(mapper))) return undefined
  return () => {
    const { j } = ctx
    const limiter = call.callee.object
    const taken = new Set(
      j(path.get('arguments', 1))
        .find(j.Identifier)
        .nodes()
        .map((n: Node) => n.name),
    )
    taken.add(nameOf(mapper)).add(limiter.name)
    const fresh = (base: string) => {
      let name = base
      for (let i = 2; taken.has(name); i++) name = `${base}${i}`
      return name
    }
    const [item, index] = [fresh('item'), fresh('index')]
    const stable = isStable(ctx, path.get('arguments', 1))
    const expr = parseExpression(
      ctx,
      `Promise.all(Array.from(_, (${item}, ${index}) => _.run(() => _(${item}, ${index}))))`,
    )
    const from = expr.arguments[0]
    const run = from.arguments[1].body
    from.arguments[0] = items
    run.callee.object = limiter
    run.arguments[0].body.callee = callee(ctx, mapper)
    call.callee = expr.callee
    call.arguments = expr.arguments
    if (!stable) addTodo(ctx, path, 'limit-deferred')
  }
}

/** `limitFunction(fn, options)` → `createLimiter(options).wrap(fn)`. */
function convertLimitFunction({ ctx, imports, binding }: PassInput, ref: ASTPath): boolean {
  const { j } = ctx
  const call: Node = ref.parent.value
  const args = call.type === 'CallExpression' && ref.name === 'callee' && plainArguments(call, 2, 2)
  const opts = args && limiterOptions(ctx, args[1])
  if (!opts) return false
  const create = j.callExpression(j.identifier(imports.use('createLimiter', binding)), [opts.build()])
  call.callee = j.memberExpression(create, j.identifier('wrap'))
  call.arguments = [args[0]]
  // The wrapped function has no `clearQueue`: a TODO at each use of it in this file.
  const declarator = ref.parent.parent
  if (declarator.value.type === 'VariableDeclarator' && declarator.value.id.type === 'Identifier') {
    const id = declarator.value.id
    for (const use of references(ctx, { local: id.name, id, statement: declarator })) {
      const member = use.parent.value
      if (member.type === 'MemberExpression' && nameOf(member.property) === 'clearQueue')
        addTodo(ctx, use, 'limit-function-clear')
    }
  }
  ctx.converted.add('p-limit')
  return true
}
