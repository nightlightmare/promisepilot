import type { ASTPath } from 'jscodeshift'
import { literalValue, nameOf, propertyKey, stringOf, type Node } from '../lib/ast'
import {
  addTodo,
  parseExpression,
  parseStatement,
  readsThisOrArguments,
  type Context,
} from '../lib/context'
import type { TodoKind } from '../lib/todo'
import type { Pass, PassInput } from './pass'

/**
 * `p-retry` → `retry`, `retryable` and `StopRetry` (design Q46, Q50):
 *
 * - `pRetry(input, opts)` → `retry(input', opts')`, `makeRetriable(fn, opts)` →
 *   `retryable(fn, opts')`; `input` keeps no parameter, its one parameter `n` becomes
 *   `{ attempt: n }`, any other expression `f` becomes `({ attempt }) => f(attempt)`;
 * - options keep their names, `minTimeout`/`maxTimeout`/`randomize`/`maxRetryTime` are renamed,
 *   p-retry's defaults are written out; callbacks without an exact equivalent stay with a TODO;
 * - `new AbortError(x)` → `new StopRetry(…)` + TODO, `instanceof AbortError` → `instanceof
 *   StopRetry`; an `AbortError` binding converts completely or not at all;
 * - anything else (missing or spread arguments, the function passed around) stays with a TODO.
 */
export const pRetry: Pass = {
  library: 'p-retry',
  convert(input) {
    const { ctx, binding, refs } = input
    if (binding.imported === 'AbortError') return convertAbortError(input)
    const target =
      binding.imported === 'default'
        ? 'retry'
        : binding.imported === 'makeRetriable'
          ? 'retryable'
          : undefined
    for (const ref of refs)
      if (!target || !convertCall(input, ref, target)) addTodo(ctx, ref, 'retry-other')
  },
}

/** `setTimeout`'s largest delay, which p-retry caps every delay at. */
const MAX_DELAY = 2 ** 31 - 1

const source = (ctx: Context, node: Node): string => ctx.j(node).toSource()

/** Every identifier name in `node`, itself included. */
const names = (ctx: Context, node: Node): Set<string> =>
  new Set([
    node.name,
    ...ctx
      .j(node)
      .find(ctx.j.Identifier)
      .nodes()
      .map((n: Node) => n.name),
  ])

const isFunction = (node: Node) =>
  node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression'

/** `pRetry(input, opts?)` or `makeRetriable(fn, opts?)` with `ref` as the callee. */
function convertCall(
  { ctx, imports, binding }: PassInput,
  ref: ASTPath,
  target: 'retry' | 'retryable',
): boolean {
  const call: Node = ref.parent.value
  const args: Node[] = call.arguments
  const plain =
    call.type === 'CallExpression' &&
    ref.name === 'callee' &&
    args.length >= 1 &&
    args.length <= 2 &&
    !args.some((a) => a.type === 'SpreadElement') &&
    // `pRetry<T>` has `retry`'s type parameter; `makeRetriable`'s does not match `retryable`'s.
    (target === 'retry' || (!call.typeParameters && !call.typeArguments))
  if (!plain) return false

  const todos: TodoKind[] = []
  const options = convertOptions(ctx, args[1], todos)
  if (options) call.arguments[1] = options
  const fn = ref.parent.get('arguments', 0)
  if (target === 'retry') convertInput(ctx, fn, todos)
  // `makeRetriable` passed its own `this` on; `retryable` calls `fn` without one.
  else if (fn.value.type === 'MemberExpression' || readsThisOrArguments(ctx, fn.value, false))
    todos.push('retry-this')
  call.callee = ctx.j.identifier(imports.use(target, binding))
  for (const kind of todos) addTodo(ctx, ref, kind)
  ctx.converted.add('p-retry')
  return true
}

/**
 * The attempt function: an inline function with no parameter stays, one plain parameter `n`
 * becomes `{ attempt: n }`, anything else is called with the attempt number from a new arrow
 * (with a TODO when evaluating it on every attempt may differ: not a name or a property chain).
 */
function convertInput(ctx: Context, path: ASTPath<Node>, todos: TodoKind[]): void {
  const fn = path.value
  const inline = isFunction(fn) && !readsThisOrArguments(ctx, fn)
  if (inline && fn.params.length === 0) return
  const param = fn.params?.[0]
  if (inline && fn.params.length === 1 && param.type === 'Identifier' && !param.optional) {
    fn.params = [pattern(ctx, 'attempt', param.name)]
    ctx.changed = true
    return
  }
  // A free name for the attempt number inside the new arrow.
  const used = names(ctx, fn)
  let name = 'attempt'
  for (let i = 2; used.has(name); i++) name = `attempt${i}`
  const text = source(ctx, fn)
  const callee =
    isChain(fn) || fn.type === 'CallExpression' || fn.type === 'MemberExpression'
      ? text
      : `(${text})`
  const param2 = name === 'attempt' ? '{ attempt }' : `{ attempt: ${name} }`
  path.replace(parseExpression(ctx, `(${param2}) => ${callee}(${name})`))
  if (!isChain(fn) && !isFunction(fn)) todos.push('retry-input')
}

/** `true` for a name or a chain of property reads on one (`api.users.get`, `this.load`). */
function isChain(node: Node): boolean {
  if (node.type === 'Identifier' || node.type === 'ThisExpression') return true
  return (
    node.type === 'MemberExpression' &&
    (!node.computed || stringOf(node.property) !== undefined) &&
    isChain(node.object)
  )
}

/** `{ key: local }` (or `{ key }`) as a parameter pattern. */
const pattern = (ctx: Context, key: string, local: string): Node =>
  parseStatement(ctx, `({ ${key == local ? key : `${key}: ${local}`} }) => 0`).expression.params[0]

const OPTIONS = new Set([
  'retries',
  'factor',
  'signal',
  'minTimeout',
  'maxTimeout',
  'randomize',
  'maxRetryTime',
  'shouldRetry',
  'onFailedAttempt',
  'shouldConsumeRetry',
  'unref',
])

/** Callbacks kept as they are, with the TODO that says why. */
const KEPT: Record<string, TodoKind> = {
  shouldRetry: 'retry-should-retry',
  onFailedAttempt: 'retry-on-failed-attempt',
  shouldConsumeRetry: 'retry-should-consume-retry',
  unref: 'retry-unref',
}

/** The key of a plain property or of a method (`shouldRetry({ error }) {…}`). */
const keyOf = (prop: Node): string | undefined =>
  propertyKey(prop) ??
  ((prop.type === 'ObjectMethod' || prop.method) && !prop.computed && prop.kind !== 'get'
    ? nameOf(prop.key)
    : undefined)

/**
 * The options object for promisepilot (design Q42, Q46), or `undefined` to leave the argument as
 * it is (an expression or an object with a spread or an unknown key: TODO).
 */
function convertOptions(ctx: Context, node: Node, todos: TodoKind[]): Node | undefined {
  const props: Node[] = node?.properties ?? []
  if (node && (node.type !== 'ObjectExpression' || !props.every((p) => OPTIONS.has(keyOf(p)!)))) {
    todos.push('retry-options')
    return undefined
  }
  const byKey = new Map(props.map((p) => [keyOf(p)!, p]))
  const parts: string[] = []
  for (const prop of props) {
    const key = keyOf(prop)!
    const v = prop.value
    if (key === 'minTimeout' || key === 'maxTimeout') {
      const renamed = key === 'minTimeout' ? 'minDelay' : 'maxDelay'
      const text =
        key === 'maxTimeout' && aboveCap(v) && !delaysFit(byKey) ? `${MAX_DELAY}` : source(ctx, v)
      parts.push(`${renamed}: ${text}`)
    } else if (key === 'randomize') {
      const flag = literalValue(v)
      if (flag !== false) todos.push('retry-randomize')
      const jitter =
        typeof flag === 'boolean'
          ? quoted(ctx, flag ? 'full' : 'none')
          : `${operand(ctx, v)} ? ${quoted(ctx, 'full')} : ${quoted(ctx, 'none')}`
      parts.push(`jitter: ${jitter}`)
    } else if (key === 'maxRetryTime') {
      // `Infinity` is p-retry's default, and as a timer delay would fire at once: dropped.
      if (isInfinity(v)) continue
      todos.push('retry-max-retry-time')
      parts.push(`totalTimeout: ${source(ctx, v)}`)
    } else {
      if (key === 'shouldRetry' && convertShouldRetry(ctx, prop)) {
        // converted in place
      } else if (KEPT[key]) todos.push(KEPT[key])
      parts.push(source(ctx, prop))
    }
  }
  // p-retry's defaults where promisepilot's differ (design Q42).
  if (!byKey.has('retries')) parts.push('retries: 10')
  if (!byKey.has('minTimeout')) parts.push('minDelay: 1000')
  if (!byKey.has('maxTimeout')) parts.push(`maxDelay: ${delaysFit(byKey) ? 'Infinity' : MAX_DELAY}`)
  if (!byKey.has('randomize')) parts.push(`jitter: ${quoted(ctx, 'none')}`)
  return parseExpression(ctx, layout(ctx, node, parts))
}

/**
 * An object literal of `parts`: on one line, or one per line if `node` spanned several. Recast
 * indents inserted code by the indentation of the line it starts on, so the layout is relative to
 * that line, and a multi-line part (printed relative to its own start) is indented as a whole.
 */
function layout(ctx: Context, node: Node, parts: string[]): string {
  const first = node?.properties[0]
  if (!first || first.loc.start.line === node.loc.start.line) return `{ ${parts.join(', ')} }`
  const indent = ' '.repeat(
    first.loc.start.column - node.loc.lines.getIndentAt(node.loc.start.line),
  )
  const comma = /,\s*\}$/.test(source(ctx, node)) ? ',' : ''
  // A template literal's lines are its value: such a part is left as printed.
  const lines = parts.map(
    (part) => indent + (part.includes('`') ? part : part.replaceAll('\n', `\n${indent}`)),
  )
  return `{\n${lines.join(',\n')}${comma}\n}`
}

const quoted = (ctx: Context, text: string) => `${ctx.quote}${text}${ctx.quote}`

/** An expression as the test of a conditional: wrapped unless it binds tighter for sure. */
const operand = (ctx: Context, node: Node): string =>
  node.type === 'Identifier' || node.type === 'MemberExpression'
    ? source(ctx, node)
    : `(${source(ctx, node)})`

const isInfinity = (node: Node) => node.type === 'Identifier' && node.name === 'Infinity'

/** `Infinity` or a number literal above p-retry's timer cap. */
const aboveCap = (node: Node) => isInfinity(node) || Number(literalValue(node)) > MAX_DELAY

/**
 * `true` when every backoff delay p-retry computes stays below its timer cap, so an unbounded
 * `maxDelay: Infinity` gives the same delays (promisepilot does not cap at `setTimeout`'s limit):
 * `retries`, `minTimeout` and `factor` are number literals or defaults.
 */
function delaysFit(byKey: Map<string, Node>): boolean {
  const number = (key: string, fallback: number) => {
    const prop = byKey.get(key)
    const v = prop ? literalValue(prop.value) : fallback
    return typeof v === 'number' ? v : NaN
  }
  // A randomized delay is up to twice as long.
  const spread = byKey.has('randomize') && literalValue(byKey.get('randomize').value) !== false
  const longest =
    number('minTimeout', 1000) * Math.max(1, number('factor', 2)) ** (number('retries', 10) - 1)
  return longest * (spread ? 2 : 1) <= MAX_DELAY
}

const CONTEXT_KEYS = new Set(['error', 'attemptNumber', 'retriesLeft'])

/**
 * `shouldRetry` as an inline function of one destructured context (`{ error, attemptNumber,
 * retriesLeft }`, only those keys; the form proves p-retry 7 or newer, design Q50) gets
 * `(error, { attempt: attemptNumber, retriesLeft })`. `false` for any other form.
 */
function convertShouldRetry(ctx: Context, prop: Node): boolean {
  const fn = prop.type === 'ObjectMethod' ? prop : prop.value
  const param = fn.params?.[0]
  const plain =
    (isFunction(fn) || fn.type === 'ObjectMethod') &&
    fn.params.length === 1 &&
    param.type === 'ObjectPattern' &&
    !param.typeAnnotation &&
    param.properties.every(
      (p: Node) => CONTEXT_KEYS.has(propertyKey(p)!) && p.value.type === 'Identifier',
    )
  if (!plain || readsThisOrArguments(ctx, fn)) return false
  const local = new Map<string, string>(
    param.properties.map((p: Node) => [propertyKey(p)!, p.value.name]),
  )
  const used = names(ctx, fn)
  let error = local.get('error') ?? '_error'
  for (let i = 2; !local.has('error') && used.has(error); i++) error = `_error${i}`
  const rest = [
    ...(local.has('attemptNumber') ? [`attempt: ${local.get('attemptNumber')}`] : []),
    ...(local.has('retriesLeft')
      ? [
          local.get('retriesLeft') === 'retriesLeft'
            ? 'retriesLeft'
            : `retriesLeft: ${local.get('retriesLeft')}`,
        ]
      : []),
  ]
  const params = rest.length ? `${error}, { ${rest.join(', ')} }` : error
  fn.params = parseStatement(ctx, `(${params}) => 0`).expression.params
  ctx.changed = true
  return true
}

/** How an `AbortError` reference is used, when the pass converts that use. */
function abortErrorUse(ref: ASTPath<Node>): 'instanceof' | 'new' | undefined {
  const parent = ref.parent.value
  if (
    parent.type === 'BinaryExpression' &&
    parent.operator === 'instanceof' &&
    ref.name === 'right'
  )
    return 'instanceof'
  const args: Node[] = parent.arguments ?? []
  return parent.type === 'NewExpression' &&
    ref.name === 'callee' &&
    args.length <= 1 &&
    !args.some((a) => a.type === 'SpreadElement')
    ? 'new'
    : undefined
}

/**
 * `AbortError`: `new AbortError(x)` → `new StopRetry(x)` for a string or template `x`, else
 * `new StopRetry(undefined, { cause: x })`, with a TODO (the rejection differs);
 * `instanceof AbortError` → `instanceof StopRetry`. Any other use keeps every use as it was.
 */
function convertAbortError({ ctx, imports, binding, refs }: PassInput): void {
  // Converted completely or not at all (ADR 41): a `throw new AbortError()` left as it is would
  // now be retried, so every use gets the TODO.
  if (!refs.every(abortErrorUse)) {
    for (const ref of refs) addTodo(ctx, ref, 'retry-other')
    return
  }
  const { j } = ctx
  for (const ref of refs) {
    const local = imports.use('StopRetry', binding)
    if (abortErrorUse(ref) === 'instanceof') {
      ref.replace(j.identifier(local))
      continue
    }
    const [arg] = ref.parent.value.arguments
    const message = !arg || stringOf(arg) !== undefined || arg.type === 'TemplateLiteral'
    const text = message
      ? `new ${local}(${arg ? source(ctx, arg) : ''})`
      : `new ${local}(undefined, { cause: ${source(ctx, arg)} })`
    ref.parent.replace(parseExpression(ctx, text))
    addTodo(ctx, ref.parent, 'retry-stop')
  }
  ctx.converted.add('p-retry')
}
