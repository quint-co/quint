/* ----------------------------------------------------------------------------------
 * Copyright 2026 Informal Systems
 * Licensed under the Apache License, Version 2.0.
 * See LICENSE in the project root for license information.
 * --------------------------------------------------------------------------------- */

/**
 * Emit untyped TLA+ from a flattened Quint module, for explicit-state model checkers.
 *
 * A built-in is printed as TLA+ syntax or as an operator of the standard or Community Modules.
 * A list is a sequence, a map is a function, and a variant is a record [tag |-> "Label", value |-> v].
 * Quint lists are indexed from 0 and TLA+ sequences from 1, so every list index is printed incremented.
 *
 * @module
 */

import { Either, left, right } from '@sweet-monads/either'
import { QuintError } from '../quintError'
import {
  QuintApp,
  QuintDeclaration,
  QuintEx,
  QuintLambda,
  QuintModule,
  QuintOpDef,
  builtinOpCodes,
} from '../ir/quintIr'
import { tlaplusName } from '../tlaplusNames'
import { TypeScheme } from '../types/base'
import { CommunityModule, communityModules, communityOperators } from './communityModules'

/** A TLA+ module to be written to the file `<name>.tla` */
export interface TlaModuleFile {
  name: string
  text: string
}

export interface EmittedTlaplus {
  root: TlaModuleFile
  /** The Community Modules that `root` extends, whose files `communityModuleFiles` gives */
  extended: CommunityModule[]
}

/**
 * Emit a flattened Quint module as a TLA+ module.
 *
 * Top-level names are printed as `tlaplusName` gives them, so the conventions of the
 * configuration file hold: `q::init` is `q_init`, `q::step` is `q_step`, and so on. The exception
 * is a name that TLA+ reserves, which `tlaIdentifier` prefixes.
 *
 * @param module a flattened module without runs, in which `convertInit` turned the assignments
 *   of the initializer into equalities, and for which `findTlaplusNameCollisions` finds nothing
 * @param types the types of the module's expressions, parameters and definitions, by IR id
 *
 * @returns the module, or one error for each construct that has no TLA+ counterpart
 */
export function emitTlaplus(module: QuintModule, types: Map<bigint, TypeScheme>): Either<QuintError[], EmittedTlaplus> {
  const emitter = new Emitter(types)
  const declarations = module.declarations.flatMap(decl => emitter.declaration(decl))
  const extended = [...emitter.usedCommunityModules]
  const dependencies = ['Naturals', ...standardModules, ...extended.flatMap(name => communityModules[name])]
  if (extended.includes('SequencesExt')) {
    dependencies.push('Bags')
  }
  if (dependencies.includes(module.name)) {
    emitter.errors.push({
      code: 'QNT411',
      message: `The module name '${module.name}' is taken by a TLA+ module that the output extends. Rename the module.`,
      reference: module.id,
    })
  }
  if (emitter.errors.length > 0) {
    return left(emitter.errors)
  }

  const title = ` MODULE ${module.name} `
  const text = [
    `${'-'.repeat(20)}${title}${'-'.repeat(20)}`,
    `EXTENDS ${[...standardModules, ...extended].join(', ')}`,
    ...declarations,
    '='.repeat(40 + title.length),
  ].join('\n\n')
  return right({ root: { name: module.name, text: text + '\n' }, extended })
}

/**
 * The TLA+ identifier that the emitter prints for a Quint name: `tlaplusName` of it, prefixed
 * with `q_` when TLA+ or a library gives that identifier a meaning.
 */
export function tlaIdentifier(name: string): string {
  const identifier = tlaplusName(name)
  // Escape an already prefixed name too, so e.g. FoldLeft and q_FoldLeft stay distinct.
  let suffix = identifier
  while (suffix.startsWith('q_') && !libraryOperators.has(suffix)) {
    suffix = suffix.slice(2)
  }
  return isKeyword(suffix) || libraryOperators.has(suffix) || communityOperators.has(suffix)
    ? `q_${identifier}`
    : identifier
}

const standardModules = ['Integers', 'Sequences', 'FiniteSets', 'TLC']

/** Whether TLA+ does not read the identifier as a name, even where it is a record field */
function isKeyword(identifier: string): boolean {
  return keywords.has(identifier) || /^[WS]F_/.test(identifier)
}

const keywords = new Set(
  `ACTION ASSUME ASSUMPTION AXIOM BOOLEAN BY CASE CHOOSE CONSTANT CONSTANTS COROLLARY DEF DEFINE DEFS DOMAIN ELSE
   ENABLED EXCEPT EXTENDS FALSE HAVE HIDE IF IN INSTANCE LAMBDA LEMMA LET LOCAL MODULE NEW OBVIOUS OMITTED ONLY
   OTHER PICK PROOF PROPOSITION PROVE QED RECURSIVE STATE STRING SUBSET SUFFICES TAKE TEMPORAL THEN THEOREM TRUE
   UNCHANGED UNION USE VARIABLE VARIABLES WITH WITNESS`.split(/\s+/)
)

/** Built-ins that are infix operators of TLA+, applied to any number of arguments */
const infix = new Map(
  Object.entries({
    eq: '=',
    neq: '/=',
    iff: '<=>',
    implies: '=>',
    and: '/\\',
    or: '\\/',
    actionAll: '/\\',
    actionAny: '\\/',
    in: '\\in',
    union: '\\union',
    intersect: '\\intersect',
    exclude: '\\',
    subseteq: '\\subseteq',
    // Without parentheses around a pair of sets, so that three sets give triples
    tuples: '\\X',
    concat: '\\o',
    iadd: '+',
    isub: '-',
    imul: '*',
    idiv: '\\div',
    imod: '%',
    ipow: '^',
    ilt: '<',
    igt: '>',
    ilte: '<=',
    igte: '>=',
    to: '..',
    leadsTo: '~>',
  })
)

/** Built-ins that are prefix operators of TLA+ */
const prefix = new Map(
  Object.entries({
    not: '~',
    iuminus: '-',
    powerset: 'SUBSET ',
    flatten: 'UNION ',
    keys: 'DOMAIN ',
    fieldNames: 'DOMAIN ',
    always: '[]',
    eventually: '<>',
    enabled: 'ENABLED ',
  })
)

/** Built-ins that are operators of the standard modules, with the same arguments */
const standardOperators = new Map(
  Object.entries({
    size: 'Cardinality',
    isFinite: 'IsFiniteSet',
    allLists: 'Seq',
    append: 'Append',
    head: 'Head',
    tail: 'Tail',
    length: 'Len',
    select: 'SelectSeq',
  })
)

/** Names from the standard modules the root may load, and the binders that the emitter adds. */
const libraryOperators = new Set([
  ...'Nat Int Seq Len Append Head Tail SubSeq SelectSeq IsFiniteSet Cardinality'.split(' '),
  ...'Print PrintT Assert JavaTime TLCGet TLCSet Permutations SortSeq RandomElement Any ToString TLCEval'.split(' '),
  ...'IsABag BagToSet SetToBag BagIn EmptyBag BagUnion SubBag BagOfAll BagCardinality CopiesIn'.split(' '),
  ...'q_only q_some q_pair q_map'.split(' '),
])

/**
 * Printer of declarations and expressions. An expression is printed so that it can be an operand
 * of any operator: it is atomic or enclosed in parentheses.
 */
class Emitter {
  errors: QuintError[] = []
  usedCommunityModules = new Set<CommunityModule>()

  constructor(private types: Map<bigint, TypeScheme>) {}

  declaration(decl: QuintDeclaration): string[] {
    switch (decl.kind) {
      case 'var':
        return [`VARIABLE ${tlaIdentifier(decl.name)}`]
      case 'const':
        return [`CONSTANT ${this.parameter(decl)}`]
      case 'assume':
        return [`ASSUME ${decl.name === '_' ? '' : `${tlaIdentifier(decl.name)} == `}${this.expr(decl.assumption)}`]
      case 'def':
        return [this.definition(decl)]
      case 'typedef':
        return []
      case 'import':
      case 'export':
      case 'instance':
        this.errors.push({ code: 'QNT411', message: `TLA+ output needs a flattened module`, reference: decl.id })
        return []
    }
  }

  /** The number of parameters of the operator that has the IR id, 0 when it is not an operator */
  private arity(id: bigint): number {
    const type = this.types.get(id)?.type
    return type?.kind === 'oper' ? type.args.length : 0
  }

  private unsupported(expr: QuintEx, construct: string): string {
    this.errors.push({ code: 'QNT411', message: `${construct} is not supported in TLA+ output`, reference: expr.id })
    return ''
  }

  /** A constant or a parameter of a definition, as `f(_, _)` when it is an operator */
  private parameter(param: { id: bigint; name: string }): string {
    const arity = this.arity(param.id)
    return tlaIdentifier(param.name) + (arity > 0 ? `(${Array(arity).fill('_').join(', ')})` : '')
  }

  private definition(def: QuintOpDef): string {
    // `def g = f` names an operator with parameters, which TLA+ can only define with its own parameters
    const arity = this.arity(def.id)
    const lambda = def.expr.kind !== 'lambda' && arity > 0 ? this.etaExpand(def.expr, arity) : def.expr
    return lambda.kind === 'lambda' && lambda.params.length > 0
      ? `${tlaIdentifier(def.name)}(${lambda.params.map(p => this.parameter(p)).join(', ')}) == ${this.expr(
          lambda.expr
        )}`
      : `${tlaIdentifier(def.name)} == ${this.expr(lambda.kind === 'lambda' ? lambda.expr : lambda)}`
  }

  /**
   * The lambda that applies the operator named by `operator` to `arity` parameters. Its
   * parameters `q_p<i>` are not Quint names, and its new nodes have the id 0, which has no type.
   */
  private etaExpand(operator: QuintEx, arity: number): QuintLambda {
    if (operator.kind !== 'name') {
      this.unsupported(operator, 'An expression that evaluates to an operator')
    }
    const args = Array.from({ length: arity }, (_, i) => ({ kind: 'name' as const, id: 0n, name: `q_p${i}` }))
    const opcode = operator.kind === 'name' ? operator.name : ''
    return {
      kind: 'lambda',
      id: operator.id,
      qualifier: 'def',
      params: args,
      expr: { kind: 'app', id: 0n, opcode, args },
    }
  }

  /** The bound variable and the body of a unary operator that is applied to each element of a set */
  private binder(operator: QuintEx): [string, string] {
    const lambda = operator.kind === 'lambda' ? operator : this.etaExpand(operator, 1)
    return [tlaIdentifier(lambda.params[0].name), this.expr(lambda.expr)]
  }

  /** An argument of a user-defined or library operator, which can be an operator itself */
  private argument(arg: QuintEx): string {
    if (arg.kind === 'name' && (builtinOpCodes as readonly string[]).includes(arg.name)) {
      return this.argument(this.etaExpand(arg, this.arity(arg.id)))
    }
    if (arg.kind !== 'lambda') {
      return this.expr(arg)
    }
    if (arg.params.some(p => this.arity(p.id) > 0)) {
      return this.unsupported(arg, 'A lambda that takes an operator')
    }
    return `LAMBDA ${arg.params.map(p => tlaIdentifier(p.name)).join(', ')}: ${this.expr(arg.expr)}`
  }

  private call(operator: string, args: QuintEx[]): string {
    return args.length > 0 ? `${operator}(${args.map(arg => this.argument(arg)).join(', ')})` : operator
  }

  private expr(expr: QuintEx): string {
    if (expr.kind !== 'name' && expr.kind !== 'lambda' && this.arity(expr.id) > 0) {
      return this.unsupported(expr, 'An expression that evaluates to an operator')
    }
    switch (expr.kind) {
      case 'bool':
        return expr.value ? 'TRUE' : 'FALSE'
      case 'int':
        return expr.value < 0n ? `(${expr.value})` : `${expr.value}`
      case 'str':
        return `"${expr.value.replace(/[\\"]/g, '\\$&')}"`
      case 'name':
        if (expr.name === 'Nat' || expr.name === 'Int') {
          return expr.name
        }
        if (expr.name === 'Bool') {
          return 'BOOLEAN'
        }
        if (expr.name === 'q::lastTrace' || (builtinOpCodes as readonly string[]).includes(expr.name)) {
          return this.unsupported(expr, `The built-in '${expr.name}' as a value`)
        }
        return tlaIdentifier(expr.name)
      case 'lambda':
        return this.unsupported(expr, 'A lambda that is not an argument of an operator')
      case 'let':
        if (expr.opdef.qualifier === 'nondet') {
          const choice = expr.opdef.expr
          if (choice.kind !== 'app' || choice.opcode !== 'oneOf') {
            return this.unsupported(choice, 'A nondet definition that is not an application of oneOf')
          }
          return `(\\E ${tlaIdentifier(expr.opdef.name)} \\in ${this.expr(choice.args[0])}: ${this.expr(expr.expr)})`
        }
        // Nothing refers to `_`, and TLA+ rejects two nested definitions of the same name
        if (expr.opdef.name === '_') {
          return this.expr(expr.expr)
        }
        return `(LET ${this.definition(expr.opdef)} IN ${this.expr(expr.expr)})`
      case 'app':
        return this.app(expr)
    }
  }

  /** The function that takes `k` to `v` for each `<<k, v>>` of the printed set `pairs` */
  private setToMap(pairs: string): string {
    this.usedCommunityModules.add('FiniteSetsExt')
    return `FoldSet(LAMBDA q_pair, q_map: ((q_pair[1] :> q_pair[2]) @@ q_map), <<>>, ${pairs})`
  }

  private app(app: QuintApp): string {
    const args = app.args
    const arg = (i: number) => this.expr(args[i])
    const index = (i: number) => `(${arg(i)} + 1)`

    if (app.opcode === 'tuples' && args.length < 2) {
      return this.unsupported(app, 'A cross product of fewer than two sets')
    }
    const infixOperator = infix.get(app.opcode)
    if (infixOperator !== undefined) {
      // `and()` and `all {}` hold, `or()` and `any {}` do not
      return args.length > 0
        ? `(${args.map(a => this.expr(a)).join(` ${infixOperator} `)})`
        : infixOperator === '/\\'
        ? 'TRUE'
        : 'FALSE'
    }
    const prefixOperator = prefix.get(app.opcode)
    if (prefixOperator !== undefined) {
      return `(${prefixOperator}${arg(0)})`
    }
    const standardOperator = standardOperators.get(app.opcode)
    if (standardOperator !== undefined) {
      return this.call(standardOperator, args)
    }

    switch (app.opcode) {
      case 'Set':
        return `{${args.map(a => this.expr(a)).join(', ')}}`
      case 'List':
      case 'Tup':
        return `<<${args.map(a => this.expr(a)).join(', ')}>>`
      case 'Map': {
        const pairs = args.map(pair =>
          pair.kind === 'app' && pair.opcode === 'Tup'
            ? `(${this.expr(pair.args[0])} :> ${this.expr(pair.args[1])})`
            : undefined
        )
        if (pairs.includes(undefined)) {
          return this.setToMap(`{${args.map(a => this.expr(a)).join(', ')}}`)
        }
        return pairs.length > 0 ? `(${pairs.join(' @@ ')})` : '<<>>'
      }
      case 'setToMap':
        return this.setToMap(arg(0))
      case 'put':
        return `((${arg(1)} :> ${arg(2)}) @@ ${arg(0)})`
      case 'setBy': {
        const [bound, body] = this.binder(args[2])
        return `[${arg(0)} EXCEPT ![${arg(1)}] = (LET ${bound} == @ IN ${body})]`
      }
      case 'variant':
        return `[tag |-> ${arg(0)}, value |-> ${arg(1)}]`
      case 'q::debug':
        return this.call('Print', args)
      case 'chooseSome':
        return `(CHOOSE q_some \\in ${arg(0)}: TRUE)`
      case 'range': {
        // Named by the id, as the first bound is in the scope of the index and can hold another range
        const position = `q_position_${app.id}`
        return `[${position} \\in 1 .. (${arg(1)} - ${arg(0)}) |-> (${arg(0)} + ${position} - 1)]`
      }
      case 'fold': {
        // FoldSet gives the element to its operator first, and Quint gives the accumulator first
        const lambda = args[2].kind === 'lambda' ? args[2] : this.etaExpand(args[2], 2)
        this.usedCommunityModules.add('FiniteSetsExt')
        return this.call('FoldSet', [{ ...lambda, params: [lambda.params[1], lambda.params[0]] }, args[1], args[0]])
      }
      case 'Rec': {
        // The empty record is the empty function, which TLA+ writes as the empty tuple
        const fields = args.flatMap((field, i) => {
          if (i % 2 === 1) {
            return []
          }
          if (field.kind !== 'str' || isKeyword(field.value)) {
            return [
              this.unsupported(field, 'A record field that is not a literal name or that TLA+ reads as a keyword'),
            ]
          }
          return [`${field.value} |-> ${arg(i + 1)}`]
        })
        return fields.length > 0 ? `[${fields.join(', ')}]` : '<<>>'
      }
      case 'foldl':
        this.usedCommunityModules.add('SequencesExt')
        return this.call('FoldLeft', [args[2], args[1], args[0]])
      case 'foldr':
        this.usedCommunityModules.add('SequencesExt')
        return this.call('FoldRight', [args[2], args[0], args[1]])
      case 'allListsUpTo':
        this.usedCommunityModules.add('SequencesExt')
        return this.call('BoundedSeq', args)
      case 'getOnlyElement':
        this.usedCommunityModules.add('FiniteSetsExt')
        return `ChooseUnique(${arg(0)}, LAMBDA q_only: TRUE)`
      case 'contains':
        return `(${arg(1)} \\in ${arg(0)})`
      case 'exists':
      case 'forall': {
        const [bound, body] = this.binder(args[1])
        return `(${app.opcode === 'exists' ? '\\E' : '\\A'} ${bound} \\in ${arg(0)}: ${body})`
      }
      case 'filter': {
        const [bound, body] = this.binder(args[1])
        return `{${bound} \\in ${arg(0)}: ${body}}`
      }
      case 'map': {
        const [bound, body] = this.binder(args[1])
        return `{${body}: ${bound} \\in ${arg(0)}}`
      }
      case 'mapBy': {
        const [bound, body] = this.binder(args[1])
        return `[${bound} \\in ${arg(0)} |-> ${body}]`
      }
      case 'setOfMaps':
        return `[${arg(0)} -> ${arg(1)}]`
      case 'get':
      case 'field':
      case 'item':
        return `${arg(0)}[${arg(1)}]`
      case 'nth':
        return `${arg(0)}[${index(1)}]`
      case 'set':
      case 'with':
        return `[${arg(0)} EXCEPT ![${arg(1)}] = ${arg(2)}]`
      case 'replaceAt':
        return `[${arg(0)} EXCEPT ![${index(1)}] = ${arg(2)}]`
      case 'slice':
        return `SubSeq(${arg(0)}, ${index(1)}, ${arg(2)})`
      case 'indices':
        return `(0 .. (Len(${arg(0)}) - 1))`
      case 'ite':
        return `(IF ${arg(0)} THEN ${arg(1)} ELSE ${arg(2)})`
      case 'matchVariant': {
        // Bound once, as each case reads the matched variant
        const matched = `q_match_${app.id}`
        const cases = args.slice(1).flatMap((label, i) => {
          if (i % 2 === 1) {
            return []
          }
          const guard = label.kind === 'str' && label.value === '_' ? 'OTHER' : `${matched}.tag = ${this.expr(label)}`
          const [bound, body] = this.binder(args[i + 2])
          return [`${guard} -> (LET ${bound} == ${matched}.value IN ${body})`]
        })
        return `(LET ${matched} == ${arg(0)} IN CASE ${cases.join(' [] ')})`
      }
      case 'assert':
        return arg(0)
      case 'assign':
        return `(${arg(0)}' = ${arg(1)})`
      case 'next':
        return `${arg(0)}'`
      // A subscript in parentheses can be any expression
      case 'orKeep':
        return `[${arg(0)}]_(${arg(1)})`
      case 'mustChange':
        return `<<${arg(0)}>>_(${arg(1)})`
      case 'weakFair':
        return `WF_(${arg(1)})(${arg(0)})`
      case 'strongFair':
        return `SF_(${arg(1)})(${arg(0)})`
      case 'oneOf':
        return this.unsupported(app, `'oneOf' outside the definition of a nondet value`)
      case 'apalache::generate':
      case 'then':
      case 'expect':
      case 'reps':
      case 'fail':
      case 'q::test':
      case 'q::testOnce':
        return this.unsupported(app, `The built-in '${app.opcode}'`)
      default:
        return this.call(tlaIdentifier(app.opcode), args)
    }
  }
}
