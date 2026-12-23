import { describe, it } from 'mocha'
import { assert } from 'chai'
import { tlaIdentifier } from '../../src/tla/emitTlaplus'
import { generateCfg } from '../../src/tlc'
import { compileText, emitCompiled } from './util'

/** A module that has the variable `x`, the actions `init` and `step`, and the given declarations */
function inModule(quint: string): string {
  return `module m { var x: int\n action init = x' = 0\n action step = x' = x\n ${quint} }`
}

/**
 * The declarations of the root module emitted for `inModule(quint)`.
 *
 * The suffix `_<id>` that flattening gives to parameters is removed, so that the expected text
 * does not depend on IR ids.
 */
async function declarations(quint: string, args: object = {}): Promise<string[]> {
  const compiled = await compileText(inModule(quint), args)
  const { root } = emitCompiled(compiled).unwrap()
  return root.text
    .replace(/_\d+\b/g, '')
    .split('\n\n')
    .map(declaration => declaration.trim())
}

/** The body that the root module gives to the definition `name` */
async function body(quint: string, name: string = 'e'): Promise<string> {
  const definition = (await declarations(quint)).find(declaration => declaration.startsWith(`${name} == `))
  return definition!.slice(name.length + 4)
}

/** The messages of the errors that emitting `inModule(quint)` returns, and whether each has an IR id */
async function errors(quint: string): Promise<{ message: string; hasReference: boolean }[]> {
  const compiled = await compileText(inModule(quint))
  const result = emitCompiled(compiled)
  assert.isTrue(result.isLeft(), 'expected the emitter to return errors')
  return (result.value as { message: string; reference?: bigint }[]).map(error => ({
    message: error.message,
    hasReference: error.reference !== undefined,
  }))
}

describe('emitTlaplus', () => {
  describe('the modules', () => {
    it('extends no Community Module that the module does not use', async () => {
      const { root, extended } = emitCompiled(await compileText(inModule('val e = Map(1 -> 2).put(3, 4)'))).unwrap()

      assert.isEmpty(extended)
      assert.match(root.text, /^-+ MODULE m -+\n\nEXTENDS Integers, Sequences, FiniteSets, TLC\n/)
      assert.match(root.text, /\n=+\n$/)
    })

    it('extends each Community Module that the module uses once', async () => {
      const compiled = await compileText(
        inModule('val e = [1].foldl([2].foldr(x, isub), iadd) + Set(x).getOnlyElement()')
      )
      const { root, extended } = emitCompiled(compiled).unwrap()

      assert.deepEqual(extended, ['SequencesExt', 'FiniteSetsExt'])
      assert.include(root.text, 'EXTENDS Integers, Sequences, FiniteSets, TLC, SequencesExt, FiniteSetsExt\n')
    })

    it('rejects a module name that would overwrite a dependency, but only when needed', async () => {
      for (const name of ['SequencesExt', 'FiniteSetsExt', 'Folds', 'Functions', 'Bags']) {
        const spec = (val: string) => inModule(val).replace('module m', `module ${name}`)
        assert.isTrue(emitCompiled(await compileText(spec(''))).isRight())
        const compiled = await compileText(spec('val e = [1].foldr(0, iadd)'))
        assert.isTrue(emitCompiled(compiled).isLeft())
      }
    })

    it('refuses a main module named after a standard module that the output loads', async () => {
      const compiled = await compileText("module Naturals { var x: int\n action init = x' = 0\n action step = x' = x }")

      assert.isTrue(emitCompiled(compiled).isLeft())
    })

    it('declares variables, constants and assumptions', async () => {
      const result = await declarations(
        'const N: int\n const f: (int, int) => int\n assume positive = N > 0\n assume _ = N < 5'
      )

      assert.includeMembers(result, [
        'VARIABLE x',
        'CONSTANT N',
        'CONSTANT f(_, _)',
        'ASSUME positive == (N > 0)',
        'ASSUME (N < 5)',
      ])
    })

    it('names the definitions that the TLC configuration refers to', async () => {
      const args = { invariant: ['x >= 0'], temporal: 'always(x >= 0)', observation: ['x == 1'] }
      const result = await declarations('', args)

      assert.includeMembers(result, [
        'q_init == init',
        'q_step == step',
        'q_inv == ((x >= 0))',
        'q_temporalProps == (([](x >= 0)))',
        'q_noObservation0 == (~(x = 1))',
      ])
      const cfg = generateCfg({
        tlaCode: '',
        moduleName: 'm',
        invariants: ['q::inv', 'q::noObservation0'],
        hasTemporal: true,
      })
      assert.equal(
        cfg,
        'INIT q_init\nNEXT q_step\nINVARIANT q_inv\nINVARIANT q_noObservation0\nPROPERTY q_temporalProps\n'
      )
    })

    it('leaves out types and runs', async () => {
      const result = await declarations('type T\n type U = int\n run r = init.then(step)')

      assert.isEmpty(result.filter(declaration => /^(T|U|r)\b/.test(declaration)))
    })
  })

  describe('names', () => {
    it('replaces :: as tlaplusName does', () => {
      assert.equal(tlaIdentifier('a::b::c'), 'a_b_c')
      assert.equal(tlaIdentifier('q::init'), 'q_init')
    })

    it('prefixes names that TLA+ and its modules give a meaning', () => {
      assert.equal(tlaIdentifier('Len'), 'q_Len')
      assert.equal(tlaIdentifier('Reverse'), 'q_Reverse')
      assert.equal(tlaIdentifier('Range'), 'q_Range')
      assert.equal(tlaIdentifier('EmptyBag'), 'q_EmptyBag')
      assert.equal(tlaIdentifier('IF'), 'q_IF')
      assert.equal(tlaIdentifier('WF_x'), 'q_WF_x')
      assert.equal(tlaIdentifier('len'), 'len')
    })

    it('prefixes a reserved name where it is declared and where it is used', async () => {
      const result = await declarations('type Op = Append(int) | Head\n val Len = 1\n val e = (Append(Len), Head)')

      assert.includeMembers(result, [
        'q_Append(__AppendParam) == [tag |-> "Append", value |-> __AppendParam]',
        'q_Head == [tag |-> "Head", value |-> <<>>]',
        'q_Len == 1',
        'e == <<q_Append(q_Len), q_Head>>',
      ])
    })

    it('keeps user names distinct from Community Module operators and the generated predicate binder', async () => {
      const result = await declarations(`val FoldLeft = 1
        val q_FoldLeft = 2
        val Max = 3
        val q_only = 4
        val e = [FoldLeft, q_FoldLeft, Max].foldl(Set(q_only).getOnlyElement(), iadd)`)

      assert.includeMembers(result, [
        'q_FoldLeft == 1',
        'q_q_FoldLeft == 2',
        'q_Max == 3',
        'q_q_only == 4',
        'e == FoldLeft(LAMBDA q_p0, q_p1: (q_p0 + q_p1), ChooseUnique({q_q_only}, LAMBDA q_only: TRUE), <<q_FoldLeft, q_q_FoldLeft, q_Max>>)',
      ])
    })

    it('prints the names of an instance with the namespaces that flattening gives them', async () => {
      const text = `module inner { const N: int\n var x: int\n action init = x' = N\n action step = x' = x }
        module outer { import inner(N = 2) as I\n action init = I::init\n action step = I::step }`
      const { root } = emitCompiled(await compileText(text, { main: 'outer' })).unwrap()

      assert.include(root.text, 'VARIABLE outer_I_x\n')
      assert.include(root.text, 'outer_I_N == 2\n')
      assert.include(root.text, 'outer_I_init == (outer_I_x = outer_I_N)\n')
      assert.include(root.text, "outer_I_step == (outer_I_x' = outer_I_x)\n")
    })
  })

  describe('actions', () => {
    it('prints the initializer as a predicate and assignments as equalities on primed variables', async () => {
      const result = await declarations('')

      assert.includeMembers(result, ['init == (x = 0)', "step == (x' = x)"])
    })

    it('prints all, any and guards', async () => {
      assert.equal(
        await body("action e = any { all { x < 3, x' = x + 1 }, x' = 0 }"),
        "(((x < 3) /\\ (x' = (x + 1))) \\/ (x' = 0))"
      )
    })

    it('prints empty blocks as their neutral elements', async () => {
      assert.equal(await body('val e = (and(), or())'), '<<TRUE, FALSE>>')
    })

    it('prints a nondet choice as an existential quantifier', async () => {
      assert.equal(
        await body("action e = { nondet v = Set(1, 2).oneOf()\n nondet w = oneOf(1.to(v))\n x' = v + w }"),
        "(\\E v \\in {1, 2}: (\\E w \\in (1 .. v): (x' = (v + w))))"
      )
    })

    it('prints an action with parameters and its application', async () => {
      const result = await declarations("action add(n: int): bool = x' = x + n\n action e = add(2)")

      assert.includeMembers(result, ["add(n) == (x' = (x + n))", 'e == add(2)'])
    })

    it('prints assert as its condition', async () => {
      assert.equal(await body("action e = all { assert(x > 0), x' = x }"), "((x > 0) /\\ (x' = x))")
    })
  })

  describe('literals, booleans and integers', () => {
    it('prints literals', async () => {
      assert.equal(await body('val e = (true, false, 42, -7, "a\\b")'), '<<TRUE, FALSE, 42, (-7), "a\\\\b">>')
    })

    it('prints boolean operators', async () => {
      assert.equal(
        await body(
          'val e = (not(true), true and false, true or false, true implies false, true iff false, 1 == 2, 1 != 2)'
        ),
        '<<(~TRUE), (TRUE /\\ FALSE), (TRUE \\/ FALSE), (TRUE => FALSE), (TRUE <=> FALSE), (1 = 2), (1 /= 2)>>'
      )
    })

    it('prints integer operators, with every operand in parentheses', async () => {
      assert.equal(
        await body('val e = (1 + 2 * 3, (1 - 2) / 3, 7 % 2, 2^3, -x)'),
        '<<(1 + (2 * 3)), ((1 - 2) \\div 3), (7 % 2), (2 ^ 3), (-x)>>'
      )
      assert.equal(await body('val e = (1 < 2, 1 <= 2, 1 > 2, 1 >= 2)'), '<<(1 < 2), (1 <= 2), (1 > 2), (1 >= 2)>>')
    })

    it('prints the built-in sets', async () => {
      assert.equal(
        await body('val e = (Nat.contains(1), Int.contains(1), Bool.contains(true), 1.to(3))'),
        '<<(1 \\in Nat), (1 \\in Int), (TRUE \\in BOOLEAN), (1 .. 3)>>'
      )
    })

    it('prints if', async () => {
      assert.equal(await body('val e = if (x > 0) 1 else 2'), '(IF (x > 0) THEN 1 ELSE 2)')
    })
  })

  describe('sets', () => {
    it('prints constructors and operators', async () => {
      assert.equal(await body('val e = (Set(), Set(1, 2))'), '<<{}, {1, 2}>>')
      assert.equal(
        await body(
          'val e = (Set(1).union(Set(2)), Set(1).intersect(Set(2)), Set(1).exclude(Set(2)), Set(1).subseteq(Set(2)))'
        ),
        '<<({1} \\union {2}), ({1} \\intersect {2}), ({1} \\ {2}), ({1} \\subseteq {2})>>'
      )
      assert.equal(await body('val e = (1.in(Set(1)), Set(1).contains(2))'), '<<(1 \\in {1}), (2 \\in {1})>>')
      assert.equal(
        await body('val e = (Set(1).powerset(), Set(Set(1)).flatten(), Set(1).size(), Set(1).isFinite())'),
        '<<(SUBSET {1}), (UNION {{1}}), Cardinality({1}), IsFiniteSet({1})>>'
      )
    })

    it('prints operators that take a lambda as TLA+ binders', async () => {
      assert.equal(await body('val e = Set(1).map(a => a + 1)'), '{(a + 1): a \\in {1}}')
      assert.equal(await body('val e = Set(1).filter(a => a > 1)'), '{a \\in {1}: (a > 1)}')
      assert.equal(await body('val e = Set(1).exists(a => a > 1)'), '(\\E a \\in {1}: (a > 1))')
      assert.equal(await body('val e = Set(1).forall(a => a > 1)'), '(\\A a \\in {1}: (a > 1))')
    })

    it('binds a fresh variable when the operator is given by name', async () => {
      assert.equal(await body('def f(a) = a + 1\n val e = Set(1).map(f)'), '{f(q_p0): q_p0 \\in {1}}')
      assert.equal(await body('val e = Set(1).map(iuminus)'), '{(-q_p0): q_p0 \\in {1}}')
    })

    it('reads the components of a tuple parameter from the bound variable', async () => {
      assert.match(
        await body('val e = Set((1, 2)).map(((a, _)) => a)'),
        /^\{\(LET a == (\w+)\[1\] IN a\): \1 \\in \{<<1, 2>>\}\}$/
      )
    })

    it('prints cross products without nesting', async () => {
      assert.equal(await body('val e = tuples(Set(1), Set(2), Set(3))'), '({1} \\X {2} \\X {3})')
    })

    it('applies library operators once', async () => {
      assert.equal(await body('val e = Set(1).fold(0, (a, b) => a + b)'), 'FoldSet(LAMBDA b, a: (a + b), 0, {1})')
      assert.equal(await body('val e = Set(1).fold(0, isub)'), 'FoldSet(LAMBDA q_p1, q_p0: (q_p0 - q_p1), 0, {1})')
      assert.equal(
        await body('val e = (Set(1).allListsUpTo(2), Set(1).getOnlyElement(), Set(1).chooseSome(), Set(1).allLists())'),
        '<<BoundedSeq({1}, 2), ChooseUnique({1}, LAMBDA q_only: TRUE), (CHOOSE q_some \\in {1}: TRUE), Seq({1})>>'
      )
    })
  })

  describe('lists', () => {
    it('prints constructors and the operators of Sequences', async () => {
      assert.equal(await body('val e = ([], [1, 2])'), '<<<<>>, <<1, 2>>>>')
      assert.equal(
        await body('val e = ([1].append(2), [1].concat([2]), [1].head(), [1].tail(), [1].length())'),
        '<<Append(<<1>>, 2), (<<1>> \\o <<2>>), Head(<<1>>), Tail(<<1>>), Len(<<1>>)>>'
      )
      assert.equal(await body('val e = [1, 2].select(a => a > 1)'), 'SelectSeq(<<1, 2>>, LAMBDA a: (a > 1))')
    })

    it('moves indices from 0-based to 1-based', async () => {
      assert.equal(await body('val e = [1, 2].nth(x)'), '<<1, 2>>[(x + 1)]')
      assert.equal(await body('val e = [1, 2][0]'), '<<1, 2>>[(0 + 1)]')
      assert.equal(await body('val e = [1, 2].replaceAt(x, 3)'), '[<<1, 2>> EXCEPT ![(x + 1)] = 3]')
      assert.equal(await body('val e = [1, 2, 3].slice(1, 3)'), 'SubSeq(<<1, 2, 3>>, (1 + 1), 3)')
      assert.equal(await body('val e = [1, 2].indices()'), '(0 .. (Len(<<1, 2>>) - 1))')
    })

    it('applies library operators once', async () => {
      assert.equal(await body('val e = range(1, 3)'), '[q_position \\in 1 .. (3 - 1) |-> (1 + q_position - 1)]')
      assert.equal(await body('def sub(a, b) = a - b\n val e = [1, 2].foldr(x, sub)'), 'FoldRight(sub, <<1, 2>>, x)')
      assert.equal(
        await body('val e = [1].foldl(0, (acc, a) => acc + a)'),
        'FoldLeft(LAMBDA acc, a: (acc + a), 0, <<1>>)'
      )
      assert.equal(
        await body('val e = [1].foldr(0, (a, acc) => acc + a)'),
        'FoldRight(LAMBDA a, acc: (acc + a), <<1>>, 0)'
      )
      assert.equal(await body('val e = [1].foldl(0, iadd)'), 'FoldLeft(LAMBDA q_p0, q_p1: (q_p0 + q_p1), 0, <<1>>)')
    })
  })

  describe('maps', () => {
    it('prints constructors', async () => {
      assert.equal(await body('val e = Map(1 -> 2, 3 -> 4)'), '((1 :> 2) @@ (3 :> 4))')
      assert.equal(await body('val e: int -> int = Map()'), '<<>>')
      assert.equal(await body('val e = Set(1).mapBy(a => a + 1)'), '[a \\in {1} |-> (a + 1)]')
      assert.equal(
        await body('val e = Set((1, 2)).setToMap()'),
        'FoldSet(LAMBDA q_pair, q_map: ((q_pair[1] :> q_pair[2]) @@ q_map), <<>>, {<<1, 2>>})'
      )
      assert.equal(await body('val e = Set(1).setOfMaps(Set(2))'), '[{1} -> {2}]')
    })

    it('prints access and update', async () => {
      const m = 'val m = Map(1 -> 2)\n'
      assert.equal(await body(m + 'val e = (m.get(1), m.keys())'), '<<m[1], (DOMAIN m)>>')
      assert.equal(await body(m + 'val e = m.set(1, 3)'), '[m EXCEPT ![1] = 3]')
      assert.equal(await body(m + 'val e = m.put(1, 3)'), '((1 :> 3) @@ m)')
      assert.equal(
        await body(m + 'val e = m.setBy(1, old => old + 1)'),
        '[m EXCEPT ![1] = (LET old == @ IN (old + 1))]'
      )
    })
  })

  describe('records and tuples', () => {
    it('prints records', async () => {
      const r = 'val r = { a: 1, b: "s" }\n'
      assert.equal(await body(r, 'r'), '[a |-> 1, b |-> "s"]')
      assert.equal(await body(r + 'val e = (r.a, r.fieldNames())'), '<<r["a"], (DOMAIN r)>>')
      assert.equal(await body(r + 'val e = r.with("a", 2)'), '[r EXCEPT !["a"] = 2]')
      assert.equal(await body(r + 'val e = { ...r, a: 2 }'), '[r EXCEPT !["a"] = 2]')
    })

    it('prints tuples', async () => {
      assert.equal(await body('val e = (1, "a")._2'), '<<1, "a">>[2]')
    })
  })

  describe('sum types', () => {
    const shape = 'type Shape = Circle(int) | Point\n'

    it('prints constructors as records, with the empty tuple for no value', async () => {
      const result = await declarations(shape + 'val e = (Circle(1), Point)')

      assert.includeMembers(result, [
        'Circle(__CircleParam) == [tag |-> "Circle", value |-> __CircleParam]',
        'Point == [tag |-> "Point", value |-> <<>>]',
      ])
    })

    it('prints match as a CASE on the tag of the variant, which is bound once', async () => {
      assert.equal(
        await body(
          shape + 'def area(s) = match s { | Circle(r) => r * r | Point => 0 }\n val e = area(Point)',
          'area(s)'
        ),
        '(LET q_match == s IN CASE q_match.tag = "Circle" -> (LET r == q_match.value IN (r * r)) [] q_match.tag = "Point" -> (LET id_ == q_match.value IN 0))'
      )
    })

    it('prints the default case as OTHER', async () => {
      assert.match(
        await body(shape + 'val e = match Point { | Circle(r) => r | _ => 0 }'),
        / \[\] OTHER -> \(LET id_ == q_match.value IN 0\)\)$/
      )
    })
  })

  describe('definitions and operators', () => {
    it('prints definitions with parameters, and operator parameters with their arity', async () => {
      const result = await declarations(
        'def twice(f: int => int, a: int): int = f(f(a))\n def inc(a) = a + 1\n val e = twice(inc, 1) + twice(a => a * 2, 1)'
      )

      assert.includeMembers(result, [
        'twice(f(_), a) == f(f(a))',
        'inc(a) == (a + 1)',
        'e == (twice(inc, 1) + twice(LAMBDA a: (a * 2), 1))',
      ])
    })

    it('gives parameters to a definition that names another operator', async () => {
      const result = await declarations('def inc(a) = a + 1\n def alias = inc\n val e = alias(1)')

      assert.include(result, 'alias(q_p0) == inc(q_p0)')
    })

    it('prints nested definitions as LET', async () => {
      assert.equal(
        await body('val e = { val a = 1\n def f(b) = a + b\n f(2) }'),
        '(LET a == 1 IN (LET f(b) == (a + b) IN f(2)))'
      )
    })

    it('gives another name to a nested definition that shadows a definition', async () => {
      const compiled = await compileText(inModule('val a = 1\n val e = { val a = 2\n a }'))
      const { root } = emitCompiled(compiled).unwrap()

      assert.match(root.text, /\ne == \(LET (a_\d+) == 2 IN \1\)\n/)
    })

    it('prints q::debug as Print', async () => {
      assert.equal(await body('val e = q::debug("value", 1)'), 'Print("value", 1)')
    })
  })

  describe('temporal operators', () => {
    it('prints always, eventually and leadsTo', async () => {
      assert.equal(await body('temporal e = always(eventually(x > 0))'), '([](<>(x > 0)))')
      assert.equal(await body('temporal e = (x == 0).leadsTo(x > 0)'), '((x = 0) ~> (x > 0))')
    })

    it('prints stuttering and fairness with the subscript in parentheses', async () => {
      assert.equal(await body('temporal e = always(step.orKeep(x))'), '([][step]_(x))')
      assert.equal(
        await body('temporal e = always(eventually(step.mustChange((x, x))))'),
        '([](<><<step>>_(<<x, x>>)))'
      )
      assert.equal(await body('temporal e = weakFair(step, x)'), 'WF_(x)(step)')
      assert.equal(await body('temporal e = strongFair(step, x)'), 'SF_(x)(step)')
    })

    it('prints enabled and next', async () => {
      assert.equal(await body('temporal e = always(enabled(step))'), '([](ENABLED step))')
      assert.equal(await body('temporal e = always(step.orKeep(x) and next(x) >= x)'), "([]([step]_(x) /\\ (x' >= x)))")
    })
  })

  describe('constructs without a TLA+ counterpart', () => {
    const cases: [string, string, string][] = [
      ['then', "action e = (x' = 1).then(x' = 2)", "The built-in 'then' is not supported in TLA+ output"],
      ['reps', "action e = 3.reps(_ => x' = 1)", "The built-in 'reps' is not supported in TLA+ output"],
      ['expect', "action e = (x' = 1).expect(x == 1)", "The built-in 'expect' is not supported in TLA+ output"],
      ['fail', "action e = (x' = 1).fail()", "The built-in 'fail' is not supported in TLA+ output"],
      [
        'apalache::generate',
        "action e = { nondet v = apalache::generate(2)\n x' = v }",
        'A nondet definition that is not an application of oneOf is not supported in TLA+ output',
      ],
      [
        'the trace of a run',
        'val e = q::lastTrace.length()',
        "The built-in 'q::lastTrace' as a value is not supported in TLA+ output",
      ],
      [
        'a cross product of one set',
        'val e = tuples(Set(1))',
        'A cross product of fewer than two sets is not supported in TLA+ output',
      ],
      [
        'a lambda over operators',
        'def app(f: (int => int) => int): int = f(a => a)\n val e = app(g => g(1))',
        'A lambda that takes an operator is not supported in TLA+ output',
      ],
      [
        'a record field that is a TLA+ keyword',
        'val e = { IF: 1 }',
        'A record field that is not a literal name or that TLA+ reads as a keyword is not supported in TLA+ output',
      ],
      [
        'an operator that is the result of an expression',
        'def app(h: int => int): int = h(1)\n val e = app({ def k(a) = a + x\n k })',
        'An expression that evaluates to an operator is not supported in TLA+ output',
      ],
    ]

    cases.forEach(([name, quint, message]) =>
      it(`returns an error with the IR id for ${name}`, async () => {
        const result = await errors(quint)

        assert.include(
          result.map(error => error.message),
          message
        )
        assert.isTrue(result.every(error => error.hasReference))
      })
    )

    it('returns an error for a module named as a module that the output extends', async () => {
      const compiled = await compileText(
        `module Sequences { var x: int\n action init = x' = 0\n action step = x' = x }`
      )
      const result = emitCompiled(compiled)

      assert.deepEqual(result.mapLeft(errs => errs.map(e => e.message)).value, [
        "The module name 'Sequences' is taken by a TLA+ module that the output extends. Rename the module.",
      ])
    })
  })
})
