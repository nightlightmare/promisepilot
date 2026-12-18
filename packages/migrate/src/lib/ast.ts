// Node helpers that work on both AST flavours jscodeshift hands out: ESTree (`babel` and `flow`
// parsers: `Literal`, `Property`, `ImportExpression`) and Babel's (`ts`/`tsx`: `StringLiteral`,
// `BooleanLiteral`, `ObjectProperty`, `ObjectMethod`, `import()` as a call of `Import`).

export type Node = any

/** The value of a literal node (`'a'`, `true`, `1`), or `undefined`. */
export const literalValue = (node: Node): unknown =>
  node?.type.endsWith('Literal') ? node.value : undefined

export const stringOf = (node: Node): string | undefined => {
  const value = literalValue(node)
  return typeof value === 'string' ? value : undefined
}

/** The name an identifier or string literal spells (`a` in `{ a: 1 }` or `{ 'a': 1 }`). */
export const nameOf = (node: Node): string | undefined =>
  node.type === 'Identifier' ? node.name : stringOf(node)

/** The key of a plain `key: value` property (not computed, not a method or accessor). */
export const propertyKey = (prop: Node): string | undefined =>
  (prop.type === 'ObjectProperty' || prop.type === 'Property') &&
  !prop.computed &&
  !prop.method &&
  (prop.kind ?? 'init') === 'init'
    ? nameOf(prop.key)
    : undefined

/** The module a dynamic `import(…)` loads, whichever flavour the parser produced. */
export const dynamicImportSource = (node: Node): Node =>
  node.type === 'ImportExpression'
    ? node.source
    : node.type === 'CallExpression' && node.callee.type === 'Import'
      ? node.arguments[0]
      : undefined

/** The module a `require('…')` call loads, or `undefined`. */
export const requireSource = (node: Node): string | undefined =>
  node.type === 'CallExpression' &&
  node.callee.type === 'Identifier' &&
  node.callee.name === 'require' &&
  node.arguments.length === 1
    ? stringOf(node.arguments[0])
    : undefined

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
