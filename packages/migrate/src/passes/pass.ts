import type { ASTPath } from 'jscodeshift'
import type { Context } from '../lib/context'
import type { Imports } from '../lib/imports'
import type { Library } from '../lib/libraries'
import type { Binding } from '../lib/sources'

/** What a per-library pass gets for one binding of its library. */
export interface PassInput {
  ctx: Context
  imports: Imports
  binding: Binding
  /** The binding's value references (type-only uses are already handled). */
  refs: ASTPath[]
}

/**
 * One library's rewrites (design Q40). A pass converts each use it can map exactly and puts a
 * TODO on the others (ADR 41); the transform removes the source import once nothing uses it.
 */
export interface Pass {
  library: Library
  convert(input: PassInput): void
}
