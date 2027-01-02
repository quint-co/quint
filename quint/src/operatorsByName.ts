/* ----------------------------------------------------------------------------------
 * Copyright 2026 Informal Systems
 * Licensed under the Apache License, Version 2.0.
 * See LICENSE in the project root for license information.
 * --------------------------------------------------------------------------------- */

/**
 * Pass lambdas to Apalache where a spec passes operators by name.
 *
 * Apalache's translation of Quint accepts only a lambda as the operator of a fold, has no type for a built-in
 * passed by name, and gives a name a single type in each definition, so it fails when a definition passes a
 * polymorphic operator by name at two types. An operator `f` passed by name is replaced with
 * `(a, b) => f(a, b)`, which has none of these problems. An operator parameter is replaced only as the
 * operator of a fold, because Apalache's type checker fails on some lambdas that apply one.
 *
 * @module
 */

import { ApalacheInput } from './apalacheBuiltins'
import { IdGenerator } from './idGenerator'
import { IRTransformer, transformModule } from './ir/IRTransformer'
import { QuintApp, QuintEx, QuintLambda, QuintLambdaParameter, QuintName } from './ir/quintIr'
import { QuintOperType, QuintType } from './ir/quintTypes'
import { LookupTable } from './names/base'
import { TypeScheme } from './types/base'

/**
 * Replace the operators passed by name in a spec with lambdas that apply them.
 *
 * @param input the flattened, analyzed spec to be sent to Apalache
 * @param idGen the id generator used for the spec
 *
 * @returns the spec with lambdas, and the names and types that they need
 */
export function expandOperatorsPassedByName(input: ApalacheInput, idGen: IdGenerator): ApalacheInput {
  const expander = new OperatorExpander(input, idGen)
  const modules = input.modules.map(m => transformModule(expander, m))
  return { ...input, modules, table: expander.table, types: expander.types }
}

class OperatorExpander implements IRTransformer {
  readonly table: LookupTable
  readonly types: Map<bigint, TypeScheme>
  private idGen: IdGenerator

  constructor(input: ApalacheInput, idGen: IdGenerator) {
    this.table = new Map(input.table)
    this.types = new Map(input.types)
    this.idGen = idGen
  }

  exitApp(app: QuintApp): QuintApp {
    const isFold = app.opcode === 'fold' || app.opcode === 'foldl'
    return { ...app, args: app.args.map(arg => this.expand(arg, isFold)) }
  }

  private expand(arg: QuintEx, isFold: boolean): QuintEx {
    const type = this.types.get(arg.id)?.type
    if (arg.kind !== 'name' || type?.kind !== 'oper') {
      return arg
    }
    // An Apalache 0.62.4 server that has handled a few requests fails to type check some lambdas that apply an
    // operator parameter of a polymorphic definition. A parameter has a single type in its scope, so it needs a
    // lambda only as the operator of a fold.
    if (!isFold && this.table.get(arg.id)?.kind === 'param') {
      return arg
    }
    return this.lambdaFor(arg, type)
  }

  private lambdaFor(operator: QuintName, type: QuintOperType): QuintLambda {
    const params = type.args.map((paramType): QuintLambdaParameter => {
      const id = this.newId(paramType)
      return { id, name: `q::arg_${id}` }
    })
    const args = params.map((param, i): QuintName => {
      const id = this.newId(type.args[i])
      this.table.set(id, { ...param, kind: 'param' })
      return { id, kind: 'name', name: param.name }
    })

    const expr: QuintApp = { id: this.newId(type.res), kind: 'app', opcode: operator.name, args }
    const def = this.table.get(operator.id)
    if (def) {
      this.table.set(expr.id, def)
    }

    return { id: operator.id, kind: 'lambda', params, qualifier: 'def', expr }
  }

  private newId(type: QuintType): bigint {
    const id = this.idGen.nextId()
    this.types.set(id, { type, typeVariables: new Set(), rowVariables: new Set() })
    return id
  }
}
