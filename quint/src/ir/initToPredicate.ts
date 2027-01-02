/* ----------------------------------------------------------------------------------
 * Copyright 2025 Informal Systems
 * Licensed under the Apache License, Version 2.0.
 * See LICENSE in the project root for license information.
 * --------------------------------------------------------------------------------- */

/**
 * Convert init definitions to predicates to be compatible with TLA+.
 * An action that is also used outside of init keeps its assignments, and init uses a converted copy of it.
 *
 * @author Gabriela Moreira
 *
 * @module
 */

import { Either, left, right } from '@sweet-monads/either'
import { IdGenerator } from '../idGenerator'
import { LookupDefinition, LookupTable } from '../names/base'
import { resolveNames } from '../names/resolver'
import { SourceMap } from '../parsing/quintParserFrontend'
import { AnalysisOutput } from '../quintAnalyzer'
import { QuintError } from '../quintError'
import { generateFreshIds } from './idRefresher'
import { IRTransformer, transformDefinition } from './IRTransformer'
import { IRVisitor, walkDeclaration } from './IRVisitor'
import { OpQualifier, QuintApp, QuintDeclaration, QuintModule, QuintName, QuintOpDef } from './quintIr'

/** The parts of a compiled spec that the conversion reads. It adds entries to the source map and to the analysis. */
export interface ConvertInitContext extends AnalysisOutput {
  table: LookupTable
  sourceMap: SourceMap
  idGen: IdGenerator
}

/**
 * Converts the action named as "q::init" and all its dependencies to
 * predicates (transforming assignments into equalities). A dependency `a`
 * that is also used outside of init is left as it is, and init uses a
 * converted copy of it, named `q::init::a`.
 *
 * @param module: the flattened module with the init definition and its dependencies
 * @param context: the lookup table, source map and analysis output for the module
 *
 * @returns The converted module and its lookup table, or errors if the spec defines the name of a copy
 */
export function convertInit(
  module: QuintModule,
  context: ConvertInitContext
): Either<QuintError[], { module: QuintModule; table: LookupTable }> {
  const usedByInit = definitionsUsedBy(
    module.declarations.filter(d => d.kind === 'def' && d.name === 'q::init'),
    context.table
  )
  const isInitAction = (d: QuintDeclaration): d is QuintOpDef =>
    d.kind === 'def' && usedByInit.has(d.id) && hasAssignment(d, context.modes)
  const usedElsewhere = definitionsUsedBy(
    module.declarations.filter(d => !isInitAction(d)),
    context.table
  )

  const copied = new Set(module.declarations.filter(d => isInitAction(d) && usedElsewhere.has(d.id)).map(d => d.id))
  const converter = new InitConverter(copied, context.table)

  const declarations = module.declarations.flatMap((d): QuintDeclaration[] => {
    if (!isInitAction(d)) {
      return [d]
    }
    const converted = transformDefinition(converter, d) as QuintOpDef
    if (!copied.has(d.id)) {
      return [converted]
    }
    const copy = generateFreshIds(converted, context.idGen, context.sourceMap, context)
    return [d, { ...(copy as QuintOpDef), name: copyName(d.name) }]
  })

  const convertedModule = { ...module, declarations }
  if (copied.size === 0) {
    return right({ module: convertedModule, table: context.table })
  }

  // The spec can define the name of a copy itself, such as `q::init::a`
  const { table, errors } = resolveNames([convertedModule])
  return errors.length > 0 ? left(errors) : right({ module: convertedModule, table })
}

function copyName(name: string): string {
  return `q::init::${name}`
}

function hasAssignment(def: QuintOpDef, modes: Map<bigint, OpQualifier>): boolean {
  // When the mode checker has no suggestion, the annotation is correct
  return (modes.get(def.id) ?? def.qualifier) === 'action'
}

/** The ids of the given declarations and of all the definitions that they use, directly or not. */
function definitionsUsedBy(declarations: QuintDeclaration[], table: LookupTable): Set<bigint> {
  const collector = new UsedDefinitionsCollector(table)
  declarations.forEach(d => {
    collector.ids.add(d.id)
    walkDeclaration(collector, d)
  })
  return collector.ids
}

class UsedDefinitionsCollector implements IRVisitor {
  ids: Set<bigint> = new Set()
  private table: LookupTable

  constructor(table: LookupTable) {
    this.table = table
  }

  enterName(name: QuintName) {
    this.collect(this.table.get(name.id))
  }

  enterApp(app: QuintApp) {
    this.collect(this.table.get(app.id))
  }

  private collect(def: LookupDefinition | undefined) {
    if (def?.kind === 'def' && !this.ids.has(def.id)) {
      this.ids.add(def.id)
      walkDeclaration(this, def)
    }
  }
}

/** Transforms assignments into equalities, and uses of copied actions into uses of their copies */
class InitConverter implements IRTransformer {
  private copied: Set<bigint>
  private table: LookupTable

  constructor(copied: Set<bigint>, table: LookupTable) {
    this.copied = copied
    this.table = table
  }

  enterApp(app: QuintApp): QuintApp {
    if (app.opcode === 'assign') {
      return { ...app, opcode: 'eq' }
    }
    return this.isCopied(app.id) ? { ...app, opcode: copyName(app.opcode) } : app
  }

  enterName(expr: QuintName): QuintName {
    return this.isCopied(expr.id) ? { ...expr, name: copyName(expr.name) } : expr
  }

  private isCopied(id: bigint): boolean {
    const def = this.table.get(id)
    return def !== undefined && this.copied.has(def.id)
  }
}
