/* ----------------------------------------------------------------------------------
 * Copyright 2026 Informal Systems
 * Licensed under the Apache License, Version 2.0.
 * See LICENSE in the project root for license information.
 * --------------------------------------------------------------------------------- */

/**
 * Built-ins whose TLA+ translation has no meaning for TLC.
 *
 * `apalache::generate(n)` becomes `Gen(n)`, which only Apalache interprets. TLC reads its definition in
 * `Apalache.tla`, the empty set, and would check a different model without a warning.
 *
 * @module
 */

import { IRVisitor, walkDeclaration, walkDefinition } from './ir/IRVisitor'
import { QuintApp, QuintDef, QuintModule, QuintName, isDef } from './ir/quintIr'
import { LookupTable } from './names/base'
import { QuintError } from './quintError'

/**
 * Find the uses of `apalache::generate` in what TLC evaluates: the definitions that `quint verify` adds for the
 * initial states, the steps and the properties, all named `q::...`, the assumptions, and the definitions they use.
 *
 * @param module the flattened module to be checked with TLC
 * @param table the lookup table for `module`
 *
 * @returns one error for each use
 */
export function findUnsupportedByTlc(module: QuintModule, table: LookupTable): QuintError[] {
  const finder = new GenerateFinder(table)
  module.declarations
    .filter(d => d.kind === 'assume' || (isDef(d) && d.name.startsWith('q::')))
    .forEach(d => walkDeclaration(finder, d))
  return finder.errors
}

class GenerateFinder implements IRVisitor {
  errors: QuintError[] = []
  private table: LookupTable
  private visited: Set<bigint> = new Set()

  constructor(table: LookupTable) {
    this.table = table
  }

  enterDef(def: QuintDef) {
    this.visited.add(def.id)
  }

  enterName(name: QuintName) {
    // The operator passed by name, as in `f(apalache::generate)`
    this.reportGenerate(name.name, name.id)
    this.visitDefinitionOf(name.id)
  }

  enterApp(app: QuintApp) {
    this.reportGenerate(app.opcode, app.id)
    this.visitDefinitionOf(app.id)
  }

  private reportGenerate(name: string, id: bigint) {
    if (name === 'apalache::generate') {
      this.errors.push({
        code: 'QNT411',
        message: `TLC does not support 'apalache::generate'. Use 'oneOf' on a finite set, or verify with --backend apalache.`,
        reference: id,
      })
    }
  }

  private visitDefinitionOf(id: bigint) {
    const def = this.table.get(id)
    if (def && def.kind !== 'param' && !this.visited.has(def.id)) {
      walkDefinition(this, def)
    }
  }
}
