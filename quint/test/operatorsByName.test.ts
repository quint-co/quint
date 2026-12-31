import { assert } from 'chai'
import { describe, it } from 'mocha'
import { flattenModules } from '../src/flattening/fullFlattener'
import { newIdGenerator } from '../src/idGenerator'
import { declarationToString } from '../src/ir/IRprinting'
import { IRVisitor, walkModule } from '../src/ir/IRVisitor'
import { QuintModule } from '../src/ir/quintIr'
import { expandOperatorsPassedByName } from '../src/operatorsByName'
import { parse } from '../src/parsing/quintParserFrontend'
import { analyzeModules } from '../src/quintAnalyzer'
import { typeSchemeToString } from '../src/types/printing'

describe('expandOperatorsPassedByName', () => {
  function expand(text: string) {
    const idGen = newIdGenerator()
    const path = { normalizedPath: 'fake_path', toSourceName: () => 'fake_path' }
    const { modules, table, sourceMap, errors } = parse(idGen, 'fake_location', path, text)
    assert.isEmpty(errors)
    const [analysisErrors, analysis] = analyzeModules(table, modules)
    assert.isEmpty(analysisErrors)
    const flat = flattenModules(modules, table, idGen, sourceMap, analysis)
    const input = { ...flat.flattenedAnalysis, modules: flat.flattenedModules, table: flat.flattenedTable }
    return expandOperatorsPassedByName(input, idGen)
  }

  function defToString(module: QuintModule, name: string): string {
    const def = module.declarations.find(d => d.kind === 'def' && d.name === name)!
    // The ids in the names of the parameters depend on the size of the module
    return declarationToString(def).replace(/q::arg_\d+/g, 'arg')
  }

  it('replaces user-defined and built-in operators with lambdas', () => {
    const { modules } = expand(`module M {
      pure def add(a, b) = a + b
      val a = Set(1).fold(0, add)
      val b = Set(1).fold(0, iadd)
    }`)

    assert.equal(defToString(modules[0], 'a'), 'val a = fold(Set(1), 0, ((arg, arg) => add(arg, arg)))')
    assert.equal(defToString(modules[0], 'b'), 'val b = fold(Set(1), 0, ((arg, arg) => iadd(arg, arg)))')
  })

  it('replaces an operator parameter passed to a fold, and leaves lambdas and values as they are', () => {
    const { modules } = expand(`module M {
      val s = Set(1)
      pure def sumWith(op) = Set(1).fold(0, op)
      val a = s.map(x => x + 1)
    }`)

    const sumWith = defToString(modules[0], 'sumWith')
    assert.match(sumWith, /fold\(Set\(1\), 0, \(\(arg, arg\) => op\w*\(arg, arg\)\)\)/)
    assert.match(defToString(modules[0], 'a'), /^val a = map\(s, \(\(x\w*\) => iadd\(x\w*, 1\)\)\)$/)
  })

  it('leaves operator parameters as they are, except in folds', () => {
    const { modules } = expand(`module M {
      pure def apply(op, a, b) = op(a, b)
      pure def forward(op, a, b) = apply(op, a, b)
    }`)

    assert.match(defToString(modules[0], 'forward'), /=> apply\(op\w*, a\w*, b\w*\)\)$/)
  })

  it('gives names and types to the parts of the lambdas', () => {
    const { modules, table, types } = expand(`module M {
      pure def has(e, s) = s.contains(e)
      pure def apply(op, a, b) = op(a, b)
      val both = apply(has, 1, Set(1)) and apply(has, "a", Set("a"))
    }`)

    const applied: string[] = []
    const visitor: IRVisitor = {
      enterApp: app => {
        if (app.opcode === 'has') {
          assert.equal(table.get(app.id)?.name, 'has')
          app.args.forEach(arg => assert.equal(table.get(arg.id)?.kind, 'param'))
          applied.push(app.args.map(arg => typeSchemeToString(types.get(arg.id)!)).join(', '))
        }
      },
    }
    walkModule(visitor, modules[0])
    assert.deepEqual(applied, ['int, Set[int]', 'str, Set[str]'])
  })
})
