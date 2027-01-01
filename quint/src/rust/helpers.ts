/* ----------------------------------------------------------------------------------
 * Copyright 2026 Informal Systems
 * Licensed under the Apache License, Version 2.0.
 * See LICENSE in the project root for license information.
 * --------------------------------------------------------------------------------- */

/**
 * Custom JSON replacer for serializing data to the Rust evaluator.
 * Handles Map/Set conversion and integer literals outside the i64 range.
 *
 * @author Yassine Boukhari
 */

import { walkExpression } from '../ir/IRVisitor'
import { QuintInstance, isSumTypeConstructor } from '../ir/quintIr'
import { LookupTable } from '../names/base'
import { replacer } from '../jsonHelper'

const I64_MIN = -(2n ** 63n)
const I64_MAX = 2n ** 63n - 1n

/**
 * Strips `importedFrom` only from lookup-table entries for closed sum-type
 * constructor references that appear syntactically inside their own instance's
 * overrides. Because override AST node IDs are unique to those override
 * expressions, this is strictly context-sensitive: it prevents infinite
 * recursion in the Rust evaluator's `compile_under_context` (#1488) while
 * leaving every constructor reference outside the override untouched.
 */
function prepareTableForRust(table: LookupTable): LookupTable {
  const instances = new Map<bigint, QuintInstance>()
  for (const def of table.values()) {
    if (def?.importedFrom?.kind === 'instance') {
      instances.set(def.importedFrom.id, def.importedFrom)
    }
  }

  if (instances.size === 0) {
    return table
  }

  const selfRefKeys = new Set<bigint>()
  for (const instance of instances.values()) {
    const recordRef = (refId: bigint) => {
      const def = table.get(refId)
      if (def?.importedFrom?.kind === 'instance' && def.importedFrom.id === instance.id && isSumTypeConstructor(def)) {
        selfRefKeys.add(refId)
      }
    }

    for (const [, expr] of instance.overrides) {
      walkExpression(
        {
          exitName: name => recordRef(name.id),
          exitApp: app => recordRef(app.id),
        },
        expr
      )
    }
  }

  if (selfRefKeys.size === 0) {
    return table
  }

  const sanitized: LookupTable = new Map(table)
  for (const refId of selfRefKeys) {
    const def = sanitized.get(refId)!
    sanitized.set(refId, { ...def, importedFrom: undefined })
  }
  return sanitized
}

export function rustEvaluatorReplacer(key: string, value: any): any {
  // Send QuintInt values outside the i64 range as strings, as the Rust
  // evaluator cannot parse JSON numbers that don't fit in 64 bits
  if (value && typeof value.value === 'bigint' && (value.value < I64_MIN || value.value > I64_MAX)) {
    return { ...value, value: value.value.toString() }
  }

  if (key === 'table' && value instanceof Map) {
    return replacer(key, prepareTableForRust(value as LookupTable))
  }

  // Delegate to standard replacer for Map/Set handling
  return replacer(key, value)
}
