import type { ASTPath } from 'jscodeshift'
import { literalValue, nameOf, propertyKey, type Node } from '../lib/ast'
import { addTodo, parseExpression, type Context } from '../lib/context'
import {
  isExactFunction,
  isFunction,
  isStable,
  isWrite,
  plainArguments,
  suspends,
} from '../lib/functions'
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

/**
 * `n` or `{ concurrency: n, rejectOnClear? }` as `createLimiter` options, or `undefined`. A
 * `rejectOnClear` that is not a literal or a variable is kept (dropping it could drop a side
 * effect); `object` (for `limitFunction`) accepts an object literal only.
 */
function limiterOptions(ctx: Context, arg: Node, object = false): LimiterOptions | undefined {
  if (arg.type !== 'ObjectExpression') {
    // Any other expression is the concurrency. An options object held in a variable makes
    // `createLimiter` throw a RangeError at once: loud, never silent.
    return object
      ? undefined
      : {
          rejects: false,
          build() {
            const options = parseExpression(ctx, '{ concurrency: _ }')
            options.properties[0].value = arg
            return options
          },
        }
  }
  const keys: unknown[] = arg.properties.map(propertyKey)
  const known = keys.every((k) => k === 'concurrency' || k === 'rejectOnClear')
  const reject = arg.properties[keys.indexOf('rejectOnClear')]
  const value: Node = reject?.value
  const pure = !reject || value.type === 'Identifier' || literalValue(value) !== undefined
  if (!known || !keys.includes('concurrency') || !pure) return undefined
  const concurrency = arg.properties[keys.indexOf('concurrency')]
  return {
    rejects: literalValue(value) === true,
    build() {
      if (!reject) return arg
      // Parsed from text, so it stays on one line (recast would spread an edited object).
      const options = parseExpression(
        ctx,
        concurrency.shorthand ? '{ concurrency }' : '{ concurrency: _ }',
      )
      if (!concurrency.shorthand) options.properties[0].value = concurrency.value
      return options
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
  const inline = parent.type === 'CallExpression' && created.name === 'callee'
  const declared =
    parent.type === 'VariableDeclarator' &&
    created.name === 'init' &&
    parent.id.type === 'Identifier'
  const edits = inline
    ? [callEdit(ctx, created.parent)]
    : declared &&
        !parent.id.typeAnnotation &&
        created.parent.parent.parent.value.type !== 'ExportNamedDeclaration'
      ? limiterUses(ctx, created.parent, opts.rejects)
      : undefined
  if (!edits || edits.includes(undefined)) {
    // Converting only some uses would call a `Limiter` as a function (design Q41).
    if (!declared) return false
    addTodo(ctx, ref, 'limit-kept')
    return true
  }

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
  // Not computed: an identifier (a `#private` name has no `name` and matches nothing).
  const property: string = parent.property.name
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
      parent.property = j.identifier(RENAMES[property]!)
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
  if (call.arguments.some((_: Node, i: number) => suspends(ctx, path.get('arguments', i))))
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
  fn.type === 'Identifier' || fn.type === 'MemberExpression'
    ? fn
    : ctx.j.parenthesizedExpression(fn)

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
    const mapperPath = path.get('arguments', 1)
    const taken = new Set(
      j(mapperPath)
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
    const params = [fresh('item'), fresh('index')].slice(0, Math.max(arity(ctx, mapperPath), 1))
    const args = params.slice(0, arity(ctx, mapperPath)).join(', ')
    const stable = isStable(ctx, mapperPath)
    const expr = parseExpression(
      ctx,
      `Promise.all(Array.from(_, (${params.join(', ')}) => _.run(() => _(${args}))))`,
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

/**
 * How many of `(item, index)` to pass to the mapper at `path`: its parameter count when it is a
 * function with fixed parameters (inline, or a local declared once and never reassigned), as the
 * extra arguments cannot reach it (and TypeScript rejects them); 2 otherwise.
 */
function arity(ctx: Context, path: ASTPath<Node>): number {
  let fn: ASTPath<Node> | undefined = path
  const { name } = path.value
  if (path.value.type === 'Identifier' && isStable(ctx, path)) {
    const parent = path.scope.lookup(name)?.getBindings()[name][0].parent
    const kind = parent?.value.type
    fn =
      kind === 'FunctionDeclaration'
        ? parent
        : kind === 'VariableDeclarator' && parent.parent.value.kind === 'const'
          ? parent.get('init')
          : undefined
  }
  return fn && isExactFunction(ctx, fn) ? Math.min(fn.value.params.length, 2) : 2
}

/** `limitFunction(fn, options)` → `createLimiter(options).wrap(fn)`. */
function convertLimitFunction({ ctx, imports, binding }: PassInput, ref: ASTPath): boolean {
  const { j } = ctx
  const call: Node = ref.parent.value
  const args = call.type === 'CallExpression' && ref.name === 'callee' && plainArguments(call, 2, 2)
  const opts = args && limiterOptions(ctx, args[1], true)
  const declarator = ref.parent.parent
  const id = declarator.value.type === 'VariableDeclarator' && declarator.value.id
  // A destructured result (`const { clearQueue } = limitFunction(…)`) has no equivalent.
  if (!opts || (id && id.type !== 'Identifier')) return false
  const create = j.callExpression(j.identifier(imports.use('createLimiter', binding)), [
    opts.build(),
  ])
  call.callee = j.memberExpression(create, j.identifier('wrap'))
  call.arguments = [args[0]]
  // The wrapped function has no `clearQueue`: a TODO at each use of it in this file.
  for (const use of id ? references(ctx, { local: id.name, id, statement: declarator }) : []) {
    const member = use.parent.value
    if (member.type === 'MemberExpression' && nameOf(member.property) === 'clearQueue')
      addTodo(ctx, use, 'limit-function-clear')
  }
  ctx.converted.add('p-limit')
  return true
}
