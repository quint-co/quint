import { describe, it } from 'mocha'
import { assert } from 'chai'
import { findTlaplusNameCollisions, tlaplusName } from '../src/tlaplusNames'
import { QuintDeclaration, QuintModule } from '../src/ir/quintIr'

function intVar(id: bigint, name: string): QuintDeclaration {
  return { id, kind: 'var', name, typeAnnotation: { id: id + 100n, kind: 'int' } }
}

function boolVal(id: bigint, name: string): QuintDeclaration {
  return { id, kind: 'def', name, qualifier: 'val', expr: { id: id + 100n, kind: 'bool', value: true } }
}

function moduleWith(declarations: QuintDeclaration[]): QuintModule {
  return { id: 0n, name: 'main', declarations }
}

describe('tlaplusName', () => {
  it('replaces each `::` with a single underscore', () => {
    assert.equal(tlaplusName('a::x'), 'a_x')
    assert.equal(tlaplusName('a::b::c'), 'a_b_c')
  })

  it('keeps names that are already TLA+ identifiers', () => {
    assert.equal(tlaplusName('a_x'), 'a_x')
    assert.equal(tlaplusName('_x1'), '_x1')
  })

  it('prefixes `id` to a name with no letter after its leading underscores', () => {
    assert.equal(tlaplusName('_1'), 'id_1')
  })
})

describe('findTlaplusNameCollisions', () => {
  it('reports a qualified name and a plain name that become the same identifier', () => {
    const errors = findTlaplusNameCollisions(moduleWith([intVar(1n, 'a::x'), intVar(2n, 'a_x')]))

    assert.deepEqual(
      errors.map(e => [e.code, e.reference]),
      [['QNT410', 2n]]
    )
    assert.include(errors[0].message, "'a::x'")
    assert.include(errors[0].message, "'a_x'")
  })

  it('reports two qualified names that become the same identifier', () => {
    const errors = findTlaplusNameCollisions(moduleWith([intVar(1n, 'a::b_c'), intVar(2n, 'a_b::c')]))

    assert.deepEqual(
      errors.map(e => [e.code, e.reference]),
      [['QNT410', 2n]]
    )
  })

  it('reports a collision between an operator and a variable', () => {
    const errors = findTlaplusNameCollisions(moduleWith([intVar(1n, 'a::x'), boolVal(2n, 'a_x')]))

    assert.deepEqual(
      errors.map(e => e.reference),
      [2n]
    )
  })

  it('reports a name that Apalache prefixes and the name it becomes', () => {
    const errors = findTlaplusNameCollisions(moduleWith([intVar(1n, '_1'), intVar(2n, 'id_1')]))

    assert.deepEqual(
      errors.map(e => e.reference),
      [2n]
    )
  })

  it('reports a named assumption and ignores an unnamed one', () => {
    const assume = (id: bigint, name: string): QuintDeclaration => ({
      id,
      kind: 'assume',
      name,
      assumption: { id: id + 100n, kind: 'bool', value: true },
    })
    const errors = findTlaplusNameCollisions(moduleWith([intVar(1n, 'a::x'), assume(2n, 'a_x'), assume(3n, '_')]))

    assert.deepEqual(
      errors.map(e => e.reference),
      [2n]
    )
  })

  it('reports nothing when every name stays distinct', () => {
    const errors = findTlaplusNameCollisions(moduleWith([intVar(1n, 'a::x'), intVar(2n, 'b_x'), boolVal(3n, 'x')]))

    assert.isEmpty(errors)
  })
})
