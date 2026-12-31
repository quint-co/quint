import { assert } from 'chai'
import { describe, it } from 'mocha'
import { flattenModules } from '../../src/flattening/fullFlattener'
import { newIdGenerator } from '../../src/idGenerator'
import { convertInit } from '../../src/ir/initToPredicate'
import { declarationToString } from '../../src/ir/IRprinting'
import { IRVisitor, walkModule } from '../../src/ir/IRVisitor'
import { parse } from '../../src/parsing/quintParserFrontend'
import { analyzeModules } from '../../src/quintAnalyzer'
import { QuintError } from '../../src/quintError'

describe('convertInit', () => {
  function convert(definitions: string) {
    const idGen = newIdGenerator()
    const path = { normalizedPath: 'fake_path', toSourceName: () => 'fake_path' }
    const text = `module M { var x: int ${definitions} }`
    const { modules, table, sourceMap, errors } = parse(idGen, 'fake_location', path, text)
    assert.isEmpty(errors)
    const [analysisErrors, analysis] = analyzeModules(table, modules)
    assert.isEmpty(analysisErrors)
    const flat = flattenModules(modules, table, idGen, sourceMap, analysis)
    const context = { ...flat.flattenedAnalysis, table: flat.flattenedTable, sourceMap, idGen }
    return { result: convertInit(flat.flattenedModules[0], context), types: context.types }
  }

  function defsOf(definitions: string): string[] {
    return convert(definitions)
      .result.unwrap()
      .module.declarations.filter(d => d.kind === 'def')
      .map(d => declarationToString(d))
  }

  it('converts the actions that only init uses', () => {
    assert.sameMembers(defsOf("action reset = x' = 0 action q::init = reset action q::step = x' = x"), [
      'action reset = eq(x, 0)',
      'action q::init = reset',
      'action q::step = assign(x, x)',
    ])
  })

  it('copies the actions that step uses too, directly or not', () => {
    const defs = defsOf(`
      action put0 = x' = 0
      action reset = put0
      action init = reset
      action q::init = init
      action q::step = any { reset, x' = x + 1 }`)

    assert.sameMembers(defs, [
      'action put0 = assign(x, 0)',
      'action q::init::put0 = eq(x, 0)',
      'action reset = put0',
      'action q::init::reset = q::init::put0',
      'action init = q::init::reset',
      'action q::init = init',
      'action q::step = actionAny(reset, assign(x, iadd(x, 1)))',
    ])
  })

  it('keeps the assignments of a local action of step that has the name of a local action of init', () => {
    const defs = defsOf(`
      action q::init = { action change = x' = 0 { change } }
      action q::step = { action change = x' = x + 1 { change } }`)

    assert.include(defs.find(d => d.startsWith('action q::init'))!, 'eq(x, 0)')
    assert.include(defs.find(d => d.startsWith('action q::step'))!, 'assign(x, iadd(x, 1))')
  })

  it('gives the copies ids of their own, with names and types', () => {
    const { result, types } = convert(`
      action add(v) = x' = v
      action q::init = add(1)
      action q::step = add(x)`)
    const { module, table } = result.unwrap()

    const ids: bigint[] = []
    const visitor: IRVisitor = {
      enterExpr: e => {
        ids.push(e.id)
        assert.isTrue(types.has(e.id))
      },
      enterName: name => assert.isTrue(table.has(name.id)),
    }
    walkModule(visitor, module)
    assert.equal(new Set(ids).size, ids.length)
  })

  it('reports a definition of the spec that has the name of a copy', () => {
    const { result } = convert(`
      action reset = x' = 0
      val q::init::reset = 1
      action q::init = reset
      action q::step = any { reset, x' = x + q::init::reset }`)

    assert.isTrue(result.isLeft())
    assert.sameMembers(
      (result.value as QuintError[]).map(e => e.code),
      ['QNT101', 'QNT101']
    )
  })
})
