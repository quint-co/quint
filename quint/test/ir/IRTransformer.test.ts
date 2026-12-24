import { describe, it } from 'mocha'
import { assert } from 'chai'
import { buildModuleWithDecls } from '../builders/ir'
import { QuintDeclaration, QuintDef, QuintEx, isDef } from '../../src/ir/quintIr'
import { moduleToString } from '../../src/ir/IRprinting'
import { IRTransformer, transformModule, transformType } from '../../src/ir/IRTransformer'
import { ConcreteRow, QuintBoolType, QuintIntType, QuintStrType, QuintType } from '../../src/ir/quintTypes'
import { parseTypeOrThrow } from '../../src/types/parser'
import { typeToString } from '../../src/ir/IRprinting'
import cloneDeep from 'lodash.clonedeep'

const quintModule = buildModuleWithDecls([
  'var a: int',
  'const B: int',
  'type MY_TYPE = int',
  'assume _ = N > 1',
  'import M.*',
  'import A(x = "rainbow") as A1',
  'val f = S.filter(x => x + 1)',
  'def l = val x = false { x }',
])

describe('enterExpr', () => {
  it('transforms expressions', () => {
    class TestTransformer implements IRTransformer {
      enterExpr(expr: QuintEx): QuintEx {
        return { kind: 'int', value: 42n, id: expr.id }
      }
    }

    const transformer = new TestTransformer()
    const result = transformModule(transformer, quintModule)

    const expectedModule = buildModuleWithDecls([
      'var a: int',
      'const B: int',
      'type MY_TYPE = int',
      'assume _ = 42',
      'import M.*',
      'import A(x = 42) as A1',
      'val f = 42',
      'def l = 42',
    ])

    assert.deepEqual(moduleToString(result), moduleToString(expectedModule))
  })

  it('transforms parameter type annotations', () => {
    class TestTransformer implements IRTransformer {
      exitType(_: QuintType): QuintType {
        return { kind: 'var', name: 'trans' }
      }
    }

    const transformer = new TestTransformer()

    const m = buildModuleWithDecls(['def foo(x: int, b: int, c: str): int = 42'])

    const transformedDecl = transformModule(transformer, m).declarations[0]
    assert(transformedDecl.kind === 'def')
    assert(transformedDecl.expr.kind === 'lambda')
    transformedDecl.expr.params.forEach(p => {
      assert(p.typeAnnotation)
      assert.deepEqual(p.typeAnnotation, { kind: 'var', name: 'trans' })
    })
  })
})

describe('enterDecl', () => {
  it('transforms declarations', () => {
    class TestTransformer implements IRTransformer {
      enterDecl(decl: QuintDeclaration): QuintDeclaration {
        if (isDef(decl)) {
          return { ...decl, name: 'NewName' }
        } else {
          return { ...decl, protoName: 'NewModuleName' }
        }
      }
    }

    const transformer = new TestTransformer()
    const result = transformModule(transformer, quintModule)

    const expectedModule = buildModuleWithDecls([
      'var NewName: int',
      'const NewName: int',
      'type NewName = int',
      'assume NewName = N > 1',
      'import NewModuleName.*',
      'import NewModuleName(x = "rainbow") as A1',
      'val NewName = S.filter(x => x + 1)',
      'def NewName = val x = false { x }',
    ])

    assert.deepEqual(moduleToString(result), moduleToString(expectedModule))
  })
})

describe('enterDef', () => {
  it('transforms definitions', () => {
    class TestTransformer implements IRTransformer {
      enterDef(def: QuintDef): QuintDef {
        return { ...def, name: 'NewName' }
      }
    }

    const transformer = new TestTransformer()
    const result = transformModule(transformer, quintModule)

    const expectedModule = buildModuleWithDecls([
      'var NewName: int',
      'const NewName: int',
      'type NewName = int',
      'assume NewName = N > 1',
      'import M.*',
      'import A(x = "rainbow") as A1',
      'val NewName = S.filter(x => x + 1)',
      'def NewName = val NewName = false { x }',
    ])

    assert.deepEqual(moduleToString(result), moduleToString(expectedModule))
  })
})

describe('enterType', () => {
  it('transforms types', () => {
    class TestTransformer implements IRTransformer {
      enterType(type: QuintType): QuintType {
        return { kind: 'bool', id: type.id }
      }
    }

    const transformer = new TestTransformer()
    const result = transformModule(transformer, quintModule)

    const expectedModule = buildModuleWithDecls([
      'var a: bool',
      'const B: bool',
      'type MY_TYPE = bool',
      'assume _ = N > 1',
      'import M.*',
      'import A(x = "rainbow") as A1',
      'val f = S.filter(x => x + 1)',
      'def l = val x = false { x }',
    ])

    assert.deepEqual(moduleToString(result), moduleToString(expectedModule))
  })
})

describe('transformType', () => {
  it('leaves the type it is given unchanged, at every depth', () => {
    class TestTransformer implements IRTransformer {
      exitLiteralType(type: QuintBoolType | QuintIntType | QuintStrType): QuintBoolType {
        return { kind: 'bool', id: type.id }
      }
    }

    const type = parseTypeOrThrow('{ a: int, b: Set[{ c: str -> List[int], d: (int, str) }], e: { f: { g: int } } }')
    const before = cloneDeep(type)

    const result = transformType(new TestTransformer(), type)

    assert.deepEqual(type, before)
    assert.deepEqual(
      typeToString(result),
      '{ a: bool, b: Set[{ c: (bool -> List[bool]), d: (bool, bool) }], e: { f: { g: bool } } }'
    )
  })
})

describe('enterConcreteRow', () => {
  it('transforms rows', () => {
    class TestTransformer implements IRTransformer {
      enterConcreteRow(row: ConcreteRow): ConcreteRow {
        return { ...row, fields: [{ fieldName: 'newField', fieldType: { kind: 'int' } }] }
      }
    }

    const quintModuleWithRow = buildModuleWithDecls(['type T = { x: int, y: bool }'])

    const transformer = new TestTransformer()
    const result = transformModule(transformer, quintModuleWithRow)

    const expectedModule = buildModuleWithDecls(['type T = { newField: int }'])

    assert.deepEqual(moduleToString(result), moduleToString(expectedModule))
  })
})

describe('transformModule', () => {
  it('leaves the module it is given unchanged, at every depth', () => {
    class TestTransformer implements IRTransformer {
      exitLiteral(expr: Extract<QuintEx, { kind: 'bool' | 'int' | 'str' }>) {
        return { kind: 'int' as const, value: 99n, id: expr.id }
      }
      exitDef(def: QuintDef): QuintDef {
        return { ...def, name: `${def.name}_t` }
      }
    }

    const input = buildModuleWithDecls([
      'var a: int',
      'const B: int',
      'type MY_TYPE = int',
      'type Box[a] = Set[a]',
      'assume _ = N > 1',
      'import M.*',
      'import A(x = "rainbow") as A1',
      'val f = S.filter(x => x + 1)',
      'def l = val x = false { x }',
    ])
    const before = cloneDeep(input)

    const result = transformModule(new TestTransformer(), input)

    const expectedModule = buildModuleWithDecls([
      'var a_t: int',
      'const B_t: int',
      'type MY_TYPE_t = int',
      'type Box_t[a] = Set[a]',
      'assume __t = N > 99',
      'import M.*',
      'import A(x = 99) as A1',
      'val f_t = S.filter(x => x + 99)',
      'def l_t = val x_t = 99 { x }',
    ])

    assert.deepEqual(input, before)
    assert.deepEqual(moduleToString(result), moduleToString(expectedModule))

    // Ensure nested mutable containers are not aliased with the input
    const inTypedef = input.declarations[3]
    const outTypedef = result.declarations[3]
    assert(inTypedef.kind === 'typedef' && outTypedef.kind === 'typedef')
    assert.deepEqual(inTypedef.params, ['a'])
    assert.deepEqual(outTypedef.params, ['a'])
    assert.notStrictEqual(outTypedef.params, inTypedef.params)

    const inInst = input.declarations[6]
    const outInst = result.declarations[6]
    assert(inInst.kind === 'instance' && outInst.kind === 'instance')
    assert.notStrictEqual(outInst.overrides[0][0], inInst.overrides[0][0])

    const inVal = input.declarations[7]
    const outVal = result.declarations[7]
    assert(inVal.kind === 'def' && outVal.kind === 'def')
    assert(inVal.expr.kind === 'app' && outVal.expr.kind === 'app')
    const inLam = inVal.expr.args[1]
    const outLam = outVal.expr.args[1]
    assert(inLam.kind === 'lambda' && outLam.kind === 'lambda')
    assert.notStrictEqual(outLam.params[0], inLam.params[0])
  })
})
