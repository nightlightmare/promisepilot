import type { ASTPath } from 'jscodeshift'
import { dynamicImportSource, nameOf, propertyKey, requireSource, stringOf, type Node } from './ast'
import { addTodo, parseStatement, removeStatement, type Context } from './context'
import { isLibrary, type Library } from './libraries'

/** One local name bound to an export of a source package (design Q44). */
export interface Binding {
  library: Library
  /** The export it refers to: `'default'` or a named export. */
  imported: string
  /** Its local name. */
  local: string
  /** The identifier node that declares it (never a reference). */
  id: Node
  /** The module system it came through; new names are imported the same way. */
  system: 'esm' | 'cjs'
  /** The top-level statement that declares it. */
  statement: ASTPath
  /** Removes the binding; its statement goes too once it declares nothing else. */
  remove(): void
}

export interface Sources {
  bindings: Binding[]
  /** `true` when the file loads an enabled source package in any form (converted or not). */
  found: boolean
}

const isTypeOnly = (kind: unknown) => kind === 'type' || kind === 'typeof'

/**
 * Finds the bindings of `libraries` in the file: default, named and aliased imports, `const x =
 * require(…)` (optionally `.default`) and destructured `require` at the top level. Every other
 * form (`import * as`, re-exports, `import()`, type-only imports, any other `require`) stays as
 * it is with a TODO.
 */
export function findSources(ctx: Context, libraries: readonly Library[]): Sources {
  const { j, root } = ctx
  const bindings: Binding[] = []
  let found = false
  const lib = (name: string | undefined) => libraries.find((l) => l === name)
  const todo = (path: ASTPath, kind: Parameters<typeof addTodo>[2]) => {
    found = true
    addTodo(ctx, path, kind)
  }

  root.find(j.ImportDeclaration).forEach((path: ASTPath<Node>) => {
    const node = path.value
    const library = lib(stringOf(node.source))
    if (!library) return
    found = true
    for (const spec of node.specifiers) {
      if (spec.type === 'ImportNamespaceSpecifier') todo(path, 'namespace-import')
      else if (isTypeOnly(node.importKind) || isTypeOnly(spec.importKind)) todo(path, 'type-only')
      else
        bindings.push({
          library,
          imported: spec.type === 'ImportDefaultSpecifier' ? 'default' : nameOf(spec.imported)!,
          local: spec.local.name,
          id: spec.local,
          system: 'esm',
          statement: path,
          remove() {
            node.specifiers = node.specifiers.filter((s: Node) => s !== spec)
            if (node.specifiers.length) ctx.changed = true
            else removeStatement(ctx, path)
          },
        })
    }
  })

  const reExport = (path: ASTPath<Node>) => {
    if (lib(stringOf(path.value.source))) todo(path, 're-export')
  }
  root.find(j.ExportNamedDeclaration).forEach(reExport)
  root.find(j.ExportAllDeclaration).forEach(reExport)

  root.find(j.Expression).forEach((path: ASTPath<Node>) => {
    if (lib(stringOf(dynamicImportSource(path.value)))) return todo(path, 'dynamic-import')
    const library = lib(requireSource(path.value))
    if (!library) return
    const added = requireBindings(ctx, path, library)
    if (!added) return todo(path, 'require')
    found = true
    bindings.push(...added)
  })

  root.find(j.TSExternalModuleReference).forEach((path: ASTPath<Node>) => {
    if (lib(stringOf(path.value.expression))) todo(path, 'require')
  })

  return { bindings, found }
}

/**
 * The bindings of a supported `require` form, or `undefined`: `const x = require(…)`,
 * `const x = require(…).default` or `const { default: x, y } = require(…)`, in a top-level
 * declaration.
 */
function requireBindings(
  ctx: Context,
  call: ASTPath<Node>,
  library: Library,
): Binding[] | undefined {
  const member = call.parent.value
  const viaDefault =
    member.type === 'MemberExpression' && !member.computed && nameOf(member.property) === 'default'
  const init = viaDefault ? call.parent : call
  const declarator = init.parent
  const statement = declarator.parent
  if (
    declarator.value.type !== 'VariableDeclarator' ||
    init.name !== 'init' ||
    statement.parent.value.type !== 'Program'
  )
    return undefined

  const id = declarator.value.id
  const removeDeclarator = () => {
    const decl = statement.value
    decl.declarations = decl.declarations.filter((d: Node) => d !== declarator.value)
    if (decl.declarations.length) ctx.changed = true
    else removeStatement(ctx, statement)
  }
  const binding = (imported: string, local: Node, remove: () => void): Binding => ({
    library,
    imported,
    local: local.name,
    id: local,
    system: 'cjs',
    statement,
    remove,
  })

  if (id.type === 'Identifier') return [binding('default', id, removeDeclarator)]
  const props: Node[] = id.type === 'ObjectPattern' && !viaDefault ? id.properties : []
  const simple = props.every((p) => propertyKey(p) !== undefined && p.value.type === 'Identifier')
  if (!props.length || !simple) return undefined
  // Removing a property re-parses the rest of the pattern, so it keeps its one-line layout; the
  // other bindings then point at their identifiers in the new pattern.
  let pattern = id
  const bindings: Binding[] = props.map((p) => {
    const key = propertyKey(p)!
    return binding(key, p.value, () => {
      const rest = pattern.properties.filter((q: Node) => propertyKey(q) !== key)
      if (!rest.length) return removeDeclarator()
      const text = rest.map((q: Node) => ctx.j(q).toSource()).join(', ')
      pattern = declarator.value.id = parseStatement(
        ctx,
        `const { ${text} } = _`,
      ).declarations[0].id
      for (const b of bindings)
        b.id = pattern.properties.find((q: Node) => propertyKey(q) === b.imported)?.value
      ctx.changed = true
    })
  })
  return bindings
}

/** Node types whose identifier children name a type, not a value. */
const TYPE_PARENTS = new Set([
  'TSTypeQuery',
  'TSTypeReference',
  'TSQualifiedName',
  'TSExpressionWithTypeArguments',
  'TSInterfaceHeritage',
  'TSClassImplements',
  'GenericTypeAnnotation',
  'TypeofTypeAnnotation',
  'QualifiedTypeIdentifier',
])

/** `true` when an identifier names something in a type (`typeof pDebounce` in a type, say). */
export const isTypeUse = (path: ASTPath): boolean => TYPE_PARENTS.has(path.parent.value.type)

/** The field of a parent node in which an identifier names something other than a variable. */
const NOT_A_REFERENCE: Record<string, string> = {
  MemberExpression: 'property',
  OptionalMemberExpression: 'property',
  TSQualifiedName: 'right',
  ObjectProperty: 'key',
  Property: 'key',
  ClassProperty: 'key',
  ClassMethod: 'key',
  ObjectMethod: 'key',
  MethodDefinition: 'key',
  TSPropertySignature: 'key',
  TSMethodSignature: 'key',
  ExportSpecifier: 'exported',
  ImportSpecifier: 'imported',
  LabeledStatement: 'label',
  BreakStatement: 'label',
  ContinueStatement: 'label',
}

/** `true` when an identifier at `path` reads a variable (not a property key, label, …). */
const isReference = (path: ASTPath<Node>): boolean =>
  NOT_A_REFERENCE[path.parent.value.type] !== path.name || path.parent.value.computed === true

/**
 * Every identifier that resolves to `binding` through scope analysis (design Q45): a local of the
 * same name in an inner scope shadows it and is left alone.
 */
export const references = (ctx: Context, binding: Binding): ASTPath[] =>
  referencesTo(ctx, binding.local, binding.statement.scope, binding.id)

/**
 * Every reference to the variable `name` declared by `id` in `scope` (see {@link references}):
 * also a local variable, such as a limiter or throttle bound with `const`.
 */
export function referencesTo(ctx: Context, name: string, scope: unknown, id: Node): ASTPath[] {
  const { j, root } = ctx
  return root
    .find(j.Identifier, { name })
    .filter(
      (p: ASTPath<Node>) => p.value !== id && isReference(p) && p.scope.lookup(name) === scope,
    )
    .paths()
}

const MODULE_DECLARATIONS = new Set([
  'ImportDeclaration',
  'ExportNamedDeclaration',
  'ExportAllDeclaration',
])

/** The source packages the file still loads, in any form (for the summary, design Q53). */
export function importedLibraries(ctx: Context): Library[] {
  const { j, root } = ctx
  const libs = new Set<Library>()
  root.find(j.Node).forEach((path: ASTPath<Node>) => {
    const node = path.value
    const name =
      node.type === 'TSExternalModuleReference'
        ? stringOf(node.expression)
        : MODULE_DECLARATIONS.has(node.type)
          ? stringOf(node.source)
          : (stringOf(dynamicImportSource(node)) ?? requireSource(node))
    if (isLibrary(name)) libs.add(name)
  })
  return [...libs].toSorted()
}
