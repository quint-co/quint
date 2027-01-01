/* ----------------------------------------------------------------------------------
 * Copyright 2026 Informal Systems
 * Licensed under the Apache License, Version 2.0.
 * See LICENSE in the project root for license information.
 * --------------------------------------------------------------------------------- */

/**
 * Names of Quint declarations in the TLA+ that Apalache prints.
 *
 * Apalache's pretty printer turns each name into a TLA+ identifier, replacing
 * `::` with `_`. Two distinct Quint names, such as `a::x` and `a_x`, can become
 * the same identifier, and the printed module then means something else than
 * the Quint spec. We report such names before compiling to TLA+.
 *
 * @module
 */

import { QuintError } from './quintError'
import { QuintAssume, QuintConst, QuintDeclaration, QuintModule, QuintOpDef, QuintVar } from './ir/quintIr'

/**
 * The TLA+ identifier that Apalache prints for a Quint name. Mirrors
 * `PrettyWriter.sanitizeID` in Apalache's `tla-io`, for the characters that
 * Quint names contain.
 */
export function tlaplusName(name: string): string {
  const prefixed = /^_*[a-zA-Z]/.test(name) ? name : 'id' + name
  return prefixed.replace(/::/g, '_')
}

/**
 * Find top-level declarations whose names become the same TLA+ identifier.
 *
 * @param module the flattened module to be compiled to TLA+
 *
 * @returns one error for each declaration whose TLA+ identifier is taken by an
 * earlier declaration
 */
export function findTlaplusNameCollisions(module: QuintModule): QuintError[] {
  const firstWithName = new Map<string, string>()
  const errors: QuintError[] = []
  module.declarations.filter(isNamedInTlaplus).forEach(decl => {
    const identifier = tlaplusName(decl.name)
    const first = firstWithName.get(identifier)
    if (first === undefined) {
      firstWithName.set(identifier, decl.name)
    } else if (first !== decl.name) {
      errors.push({
        code: 'QNT410',
        message: `'${first}' and '${decl.name}' both become '${identifier}' in TLA+, so the TLA+ module would not match the Quint spec. Rename one of them.`,
        reference: decl.id,
      })
    }
  })
  return errors
}

/** Whether Apalache prints the declaration under its name */
function isNamedInTlaplus(decl: QuintDeclaration): decl is QuintOpDef | QuintConst | QuintVar | QuintAssume {
  switch (decl.kind) {
    case 'var':
    case 'const':
    case 'def':
      return true
    case 'assume':
      return decl.name !== '_'
    case 'typedef':
    case 'import':
    case 'export':
    case 'instance':
      return false
  }
}
