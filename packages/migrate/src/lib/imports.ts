import type { ASTPath } from 'jscodeshift'
import { propertyKey, requireSource, stringOf, type Node } from './ast'
import { parseStatement, type Context } from './context'
import type { Binding } from './sources'

interface Target {
  /** Export name → local name of what the file already imports from promisepilot. */
  names: Map<string, string>
  /** Adds `name as local` to the import or `require`, creating it after `anchor` if needed. */
  add(name: string, local: string, anchor: ASTPath<Node>): void
}

/**
 * Imports promisepilot names (design Q44): from the root `'promisepilot'`, in the module system
 * of the binding being converted, merged into an existing import or destructured `require`, and
 * aliased (`debounceAsync as pilotDebounceAsync`) when the name is taken in the file.
 */
export interface Imports {
  /** The local name to use for promisepilot's `name` in place of `binding`. */
  use(name: string, binding: Binding): string
}

export function createImports(ctx: Context): Imports {
  const { j, root } = ctx
  let taken: Set<string> | undefined
  const targets = { esm: esmTarget(ctx), cjs: cjsTarget(ctx) }

  return {
    use(name, binding) {
      const target = targets[binding.system]
      const existing = target.names.get(name)
      if (existing) return existing
      // Any identifier of that name counts as taken: conservative, but never wrong.
      taken ??= new Set(
        root
          .find(j.Identifier)
          .nodes()
          .map((n: Node) => n.name),
      )
      const base = `pilot${name[0]!.toUpperCase()}${name.slice(1)}`
      let local = name
      for (let i = 1; taken.has(local); i++) local = i == 1 ? base : `${base}${i}`
      taken.add(local)
      target.names.set(name, local)
      target.add(name, local, binding.statement)
      ctx.changed = true
      return local
    },
  }
}

function esmTarget(ctx: Context): Target {
  const { j, root } = ctx
  const decl: Node = root
    .find(j.ImportDeclaration)
    .filter(
      (p: ASTPath<Node>) =>
        stringOf(p.value.source) === 'promisepilot' &&
        p.value.importKind !== 'type' &&
        !p.value.specifiers.some((s: Node) => s.type === 'ImportNamespaceSpecifier'),
    )
    .nodes()[0]
  const names = new Map<string, string>()
  for (const s of decl?.specifiers ?? [])
    if (s.type === 'ImportSpecifier' && s.importKind !== 'type')
      names.set(s.imported.name, s.local.name)
  let target = decl
  return {
    names,
    add(name, local, anchor) {
      const spec = j.importSpecifier(j.identifier(name), j.identifier(local))
      if (target) target.specifiers.push(spec)
      else {
        target = j.importDeclaration([spec], j.stringLiteral('promisepilot'))
        anchor.insertAfter(target)
      }
    },
  }
}

function cjsTarget(ctx: Context): Target {
  const { j, root } = ctx
  const declarator: Node = root
    .find(j.VariableDeclarator)
    .filter((p: ASTPath<Node>) => {
      const { id, init } = p.value
      return (
        id.type === 'ObjectPattern' &&
        requireSource(init) === 'promisepilot' &&
        p.parent.parent.value.type === 'Program'
      )
    })
    .nodes()[0]
  const names = new Map<string, string>()
  // The pattern's entries as written; the pattern is re-parsed from them on every addition.
  const entries: string[] = []
  const rest: string[] = []
  for (const p of declarator?.id.properties ?? []) {
    const key = propertyKey(p)
    if (key && p.value.type === 'Identifier') names.set(key, p.value.name)
    const text: string = j(p).toSource()
    // A rest element (`...others`) must stay last.
    ;(text.startsWith('...') ? rest : entries).push(text)
  }
  let target = declarator
  return {
    names,
    add(name, local, anchor) {
      entries.push(name == local ? name : `${name}: ${local}`)
      const pattern = `{ ${[...entries, ...rest].join(', ')} }`
      if (target) target.id = parseStatement(ctx, `const ${pattern} = _`).declarations[0].id
      else {
        const q = ctx.quote
        const decl = parseStatement(
          ctx,
          `${anchor.value.kind} ${pattern} = require(${q}promisepilot${q});`,
        )
        target = decl.declarations[0]
        anchor.insertAfter(decl)
      }
    },
  }
}
