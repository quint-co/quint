import { assert } from 'chai'
import { describe, it } from 'mocha'
import { flattenModules } from '../src/flattening/fullFlattener'
import { newIdGenerator } from '../src/idGenerator'
import { parse } from '../src/parsing/quintParserFrontend'
import { analyzeModules } from '../src/quintAnalyzer'
import { findUnsupportedByTlc } from '../src/tlcUnsupported'

describe('findUnsupportedByTlc', () => {
  function find(definitions: string) {
    const text = `module M {
      var x: int
      action generateStep = {
        nondet s: Set[int] = apalache::generate(3)
        x' = s.size()
      }
      ${definitions}
    }`
    const idGen = newIdGenerator()
    const path = { normalizedPath: 'fake_path', toSourceName: () => 'fake_path' }
    const { modules, table, sourceMap, errors } = parse(idGen, 'fake_location', path, text)
    assert.isEmpty(errors)
    const [analysisErrors, analysis] = analyzeModules(table, modules)
    assert.isEmpty(analysisErrors)
    const flat = flattenModules(modules, table, idGen, sourceMap, analysis)
    return findUnsupportedByTlc(flat.flattenedModules[0], flat.flattenedTable)
  }

  it('reports apalache::generate once when it is reached through other definitions', () => {
    const errors = find(`
      action moves = any { generateStep, all { x > 0, generateStep } }
      action q::step = moves`)
    assert.deepEqual(
      errors.map(e => e.code),
      ['QNT411']
    )
  })

  it('reports apalache::generate in an operator applied to arguments', () => {
    const errors = find(`
      action generateUpTo(n: int): bool = {
        nondet s: Set[int] = apalache::generate(n)
        x' = s.size()
      }
      action q::step = generateUpTo(3)`)
    assert.deepEqual(
      errors.map(e => e.code),
      ['QNT411']
    )
  })

  it('reports apalache::generate reached from an assumption', () => {
    const errors = find(`
      pure val empty = {
        nondet s: Set[int] = apalache::generate(3)
        s.size() == 0
      }
      assume isEmpty = empty
      action q::step = x' = x`)
    assert.deepEqual(
      errors.map(e => e.code),
      ['QNT411']
    )
  })

  it('reports apalache::generate passed by name', () => {
    const errors = find(`
      pure def apply(f: int => Set[int], n: int): Set[int] = f(n)
      action q::step = {
        nondet s: Set[int] = oneOf(Set(apply(apalache::generate, 3)))
        x' = s.size()
      }`)
    assert.deepEqual(
      errors.map(e => e.code),
      ['QNT411']
    )
  })

  it('ignores apalache::generate in definitions that TLC does not evaluate', () => {
    assert.isEmpty(find("action q::step = x' = x"))
  })
})
