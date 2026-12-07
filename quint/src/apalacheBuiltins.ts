/* ----------------------------------------------------------------------------------
 * Copyright 2026 Informal Systems
 * Licensed under the Apache License, Version 2.0.
 * See LICENSE in the project root for license information.
 * --------------------------------------------------------------------------------- */

/**
 * Quint definitions of the built-in operators that Apalache does not implement.
 *
 * Apalache translates a flattened module to TLA+, and it fails on built-ins it does not
 * know (#1568). Before a module is sent to Apalache, applications of these built-ins, and
 * the built-ins passed by name, are redirected to equivalent Quint definitions, added to
 * the module.
 *
 * @module
 */

import { Either, left, right } from '@sweet-monads/either'
import { IdGenerator } from './idGenerator'
import { IRTransformer, transformModule } from './ir/IRTransformer'
import { IRVisitor, walkModule } from './ir/IRVisitor'
import { QuintApp, QuintModule, QuintName } from './ir/quintIr'
import { LookupTable } from './names/base'
import { resolveNames } from './names/resolver'
import { unshadowNames } from './names/unshadower'
import { parseDefOrThrow } from './parsing/quintParserFrontend'
import { AnalysisOutput, analyzeInc } from './quintAnalyzer'
import { QuintError } from './quintError'

/**
 * For each built-in that Apalache does not implement, the name and text of its Quint definition.
 * Where the built-in fails, `getOnlyElement` on a set that is not a singleton, the definition is a
 * `CHOOSE` over an empty set: Apalache gives an unspecified value, and TLC reports an error.
 */
const definitions: Map<string, { name: string; text: string }> = new Map([
  [
    'allListsUpTo',
    {
      name: 'q::allListsUpTo',
      text: `pure def q::allListsUpTo(s: Set[a], maxLength: int): Set[List[a]] =
        1.to(maxLength).fold(Set([]), (lists, _) => Set([]).union(lists.map(l => s.map(x => l.append(x))).flatten()))`,
    },
  ],
  [
    'getOnlyElement',
    {
      name: 'q::getOnlyElement',
      text: `pure def q::getOnlyElement(s: Set[a]): a = s.filter(x => s == Set(x)).chooseSome()`,
    },
  ],
  [
    'foldr',
    {
      name: 'q::foldr',
      text: `pure def q::foldr(l: List[a], init: b, op: (a, b) => b): b =
        l.foldl([], (reversed, e) => [e].concat(reversed)).foldl(init, (acc, e) => op(e, acc))`,
    },
  ],
  [
    'q::debug',
    {
      name: 'q::debugValue',
      text: `pure def q::debugValue(msg: str, value: a): a = value`,
    },
  ],
])

/** The parts of a flattened, analyzed spec that are sent to Apalache. */
export interface ApalacheInput extends AnalysisOutput {
  modules: QuintModule[]
  table: LookupTable
}

/**
 * Redirect the built-ins that Apalache does not implement, applied or passed by name, to Quint definitions of them.
 *
 * @param module a flattened module, which refers to no other module
 * @param table the lookup table for `module`
 * @param analysis the analysis output for `module`, which is extended with the added definitions
 * @param idGen the id generator used for `module`
 *
 * @returns the module with the definitions it needs, its lookup table and analysis output,
 *          or the errors from resolving and analyzing them
 */
export function defineBuiltinsForApalache(
  module: QuintModule,
  table: LookupTable,
  analysis: AnalysisOutput,
  idGen: IdGenerator
): Either<QuintError[], ApalacheInput> {
  const finder = new UsedBuiltinsFinder()
  walkModule(finder, module)
  const used = [...definitions.keys()].filter(op => finder.used.has(op))
  if (used.length === 0) {
    return right({ ...analysis, modules: [module], table })
  }

  const parsed = used.map(op => parseDefOrThrow(definitions.get(op)!.text, idGen))
  const redirected = transformModule(new BuiltinRedirector(), module)
  const parsedResolution = resolveNames([{ ...redirected, declarations: [...parsed, ...redirected.declarations] }])
  if (parsedResolution.errors.length > 0) {
    // The module itself resolved before, so these errors come from its names clashing with the added definitions
    return left(
      parsedResolution.errors.map(e => ({
        ...e,
        message: `${e.message}. The prefix 'q::' is reserved for Quint's own definitions.`,
      }))
    )
  }

  // Apalache's TLA+ forbids shadowing, so the definitions' local names must not hide the module's names
  const defs = unshadowNames({ ...module, declarations: parsed }, parsedResolution.table).declarations
  const withDefs = { ...redirected, declarations: [...defs, ...redirected.declarations] }
  const resolution = resolveNames([withDefs])
  if (resolution.errors.length > 0) {
    return left(resolution.errors)
  }

  const [errors, output] = analyzeInc(analysis, resolution.table, defs)
  if (errors.length > 0) {
    return left(errors)
  }

  return right({
    types: new Map([...analysis.types, ...output.types]),
    effects: new Map([...analysis.effects, ...output.effects]),
    modes: new Map([...analysis.modes, ...output.modes]),
    modules: [withDefs],
    table: resolution.table,
  })
}

class UsedBuiltinsFinder implements IRVisitor {
  used: Set<string> = new Set()

  enterApp(app: QuintApp) {
    this.used.add(app.opcode)
  }

  enterName(name: QuintName) {
    this.used.add(name.name)
  }
}

class BuiltinRedirector implements IRTransformer {
  exitApp(app: QuintApp): QuintApp {
    const def = definitions.get(app.opcode)
    return def ? { ...app, opcode: def.name } : app
  }

  exitName(name: QuintName): QuintName {
    const def = definitions.get(name.name)
    return def ? { ...name, name: def.name } : name
  }
}
