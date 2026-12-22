import { assert } from 'chai'
import { describe, it } from 'mocha'
import { defineBuiltinsForApalache } from '../src/apalacheBuiltins'
import { flattenModules } from '../src/flattening/fullFlattener'
import { newIdGenerator } from '../src/idGenerator'
import { expressionToString } from '../src/ir/IRprinting'
import { IRVisitor, walkModule } from '../src/ir/IRVisitor'
import { QuintApp, QuintModule, QuintName, QuintOpDef } from '../src/ir/quintIr'
import { LookupTable } from '../src/names/base'
import { parse } from '../src/parsing/quintParserFrontend'
import { SourceLookupPath } from '../src/parsing/sourceResolver'
import { analyzeModules } from '../src/quintAnalyzer'
import { QuintError, quintErrorToString } from '../src/quintError'
import { newRng } from '../src/rng'
import { Evaluator } from '../src/runtime/impl/evaluator'
import { newTraceRecorder } from '../src/runtime/trace'

describe('defineBuiltinsForApalache', () => {
  function define(text: string, main: string) {
    const idGen = newIdGenerator()
    const path: SourceLookupPath = { normalizedPath: 'fake_path', toSourceName: () => 'fake_path' }
    const { modules, table, sourceMap, errors } = parse(idGen, 'fake_location', path, text)
    assert.isEmpty(errors)
    const [analysisErrors, analysis] = analyzeModules(table, modules)
    assert.isEmpty(analysisErrors)
    const flat = flattenModules(modules, table, idGen, sourceMap, analysis)
    const module = flat.flattenedModules.find(m => m.name === main)!
    const result = defineBuiltinsForApalache(module, flat.flattenedTable, flat.flattenedAnalysis, idGen)
    return { module, table: flat.flattenedTable, result }
  }

  function appsOf(module: QuintModule): QuintApp[] {
    const apps: QuintApp[] = []
    const visitor: IRVisitor = { enterApp: app => apps.push(app) }
    walkModule(visitor, module)
    return apps
  }

  function namesOf(module: QuintModule): QuintName[] {
    const names: QuintName[] = []
    const visitor: IRVisitor = { enterName: name => names.push(name) }
    walkModule(visitor, module)
    return names
  }

  function valueOf(module: QuintModule, table: LookupTable, name: string): string {
    const def = module.declarations.find(d => d.kind === 'def' && d.name === name) as QuintOpDef
    const rng = newRng()
    const value = new Evaluator(table, newTraceRecorder(0, rng), rng).evaluate(def.expr)
    if (value.isLeft()) {
      assert.fail(`${name}: ${quintErrorToString(value.value)}`)
    }
    return expressionToString(value.value)
  }

  const builtins = ['allListsUpTo', 'getOnlyElement', 'foldr', 'q::debug']

  it('redirects the built-ins used in an instance to definitions that have types', () => {
    const text = `module M {
      const C: Set[int]
      pure val a = C.allListsUpTo(2)
      pure val b = C.getOnlyElement()
      pure val c = [1, 2].foldr(0, (e, acc) => e + acc)
      pure val d = q::debug("d", 1)
      pure val e = Set(C).map(getOnlyElement)
    }

    module Main {
      import M(C = Set(1)).*
      val total = a.size() + b + c + d + e.size()
    }`
    const { result } = define(text, 'Main')

    assert.isTrue(result.isRight())
    const { modules, table, types } = result.unwrap()
    const apps = appsOf(modules[0])
    assert.isEmpty(apps.filter(app => builtins.includes(app.opcode)))
    const names = namesOf(modules[0])
    assert.isEmpty(names.filter(name => builtins.includes(name.name)))

    const defined = ['q::allListsUpTo', 'q::getOnlyElement', 'q::foldr', 'q::debugValue']
    assert.sameMembers(
      modules[0].declarations.slice(0, 4).map(d => (d.kind === 'def' ? d.name : d.kind)),
      defined
    )
    defined.forEach(name => {
      const app = apps.find(a => a.opcode === name)!
      const def = table.get(app.id)!
      const moduleDef = modules[0].declarations.find(d => d.kind === 'def' && d.name === name) as QuintOpDef
      assert.deepEqual((def as QuintOpDef).expr, moduleDef.expr)
      assert.isTrue(types.has(def.id))
    })
    const byName = names.find(n => n.name === 'q::getOnlyElement')!
    assert.strictEqual(table.get(byName.id)!.id, table.get(apps.find(a => a.opcode === 'q::getOnlyElement')!.id)!.id)
  })

  it('adds only the definitions that the module uses, applied or passed by name', () => {
    const text = `module Main {
      val v = [1].foldr(0, (e, acc) => e + acc)
      val w = Set(Set(1)).map(getOnlyElement)
    }`
    const { result } = define(text, 'Main')

    const names = result.unwrap().modules[0].declarations.map(d => (d.kind === 'def' ? d.name : d.kind))
    assert.sameMembers(names, ['q::foldr', 'q::getOnlyElement', 'v', 'w'])
  })

  // The TypeScript evaluator has no `chooseSome`, which the definition of `getOnlyElement` uses
  it('defines allListsUpTo and foldr to give the values of the built-ins', () => {
    const text = `module Main {
      val upToTwo = Set(1, 2).allListsUpTo(2)
      val upToMinusOne = Set(1, 2).allListsUpTo(-1)
      val appended = [1, 2, 3].foldr([], (e, acc) => acc.append(e))
      val subtracted = [1, 2, 3].foldr(0, (e, acc) => e - acc)
    }`
    const { module, table, result } = define(text, 'Main')
    const { modules, table: definedTable } = result.unwrap()

    ;['upToTwo', 'upToMinusOne', 'appended', 'subtracted'].forEach(name =>
      assert.strictEqual(valueOf(modules[0], definedTable, name), valueOf(module, table, name), name)
    )
  })

  it('leaves a module without these built-ins unchanged', () => {
    const { module, result } = define(`module Main { val v = Set(1).size() }`, 'Main')

    assert.strictEqual(result.unwrap().modules[0], module)
  })

  it('reports a conflict with a user definition of the same name', () => {
    const text = `module Main {
      pure def q::foldr(l: List[int]): int = 0
      val v = [1].foldr(q::foldr([]), (e, acc) => e + acc)
    }`
    const { module, result } = define(text, 'Main')
    const userDef = module.declarations.find(d => d.kind === 'def' && d.name === 'q::foldr')!

    const message =
      "Conflicting definitions found for name 'q::foldr' in module 'Main'. The prefix 'q::' is reserved for Quint's own definitions."
    assert.isTrue(result.isLeft())
    const errors = result.value as QuintError[]
    // One error for each of the two definitions: the user's, and the added one
    assert.sameMembers(
      errors.map(e => e.code),
      ['QNT101', 'QNT101']
    )
    assert.deepInclude(errors, { code: 'QNT101', message, reference: userDef.id, data: {} })
  })
})
