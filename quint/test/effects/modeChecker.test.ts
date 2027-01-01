import { describe, it } from 'mocha'
import { assert } from 'chai'
import { OpQualifier } from '../../src/ir/quintIr'
import { EffectInferrer } from '../../src/effects/inferrer'
import { ModeChecker } from '../../src/effects/modeChecker'
import { QuintError, quintErrorToString } from '../../src/quintError'
import { errorTreeToString } from '../../src/errorTree'
import { parseMockedModule } from '../util'

describe('checkModes', () => {
  const baseDefs = ['var x: int', 'var y: bool']

  function checkMockedDefs(defs: string[]): [Map<bigint, QuintError>, Map<bigint, OpQualifier>] {
    const text = `module A { const c: int } module wrapper { ${baseDefs.concat(defs).join('\n')} }`
    const { modules, table } = parseMockedModule(text)
    const wrapper = modules.find(m => m.name === 'wrapper')!

    const inferrer = new EffectInferrer(table)
    const [errors, effects] = inferrer.inferEffects(wrapper.declarations)

    assert.isEmpty(errors, `Should find no errors, found: ${[...errors.values()].map(errorTreeToString)}`)

    const modeChecker = new ModeChecker()

    return modeChecker.checkModes(wrapper.declarations, effects)
  }

  it('finds mode errors between action and def', () => {
    const defs = [`def a(p) = x' = p`]

    const [errors, _suggestions] = checkMockedDefs(defs)

    assert.sameDeepMembers(
      [...errors.entries()],
      [
        [
          13n,
          {
            message:
              "def operators may only read state variables, but operator `a` updates variables 'x'. Use action instead.",
            code: 'QNT200',
            reference: 13n,
            data: { fix: { kind: 'replace', original: 'def', replacement: 'action' } },
          },
        ],
      ]
    )
  })

  it('finds no errors for correct action', () => {
    const defs = [`action a(p) = x' = p`]

    const [errors, suggestions] = checkMockedDefs(defs)

    assert.isEmpty(errors, `Should find no errors, found: ${[...errors.values()].map(quintErrorToString)}`)
    assert.deepEqual(suggestions.size, 0)
  })

  it('checks invariants and observations as vals, without suggesting a qualifier that drops their role', () => {
    const defs = [
      `invariant inv = x > 0`,
      `observation obs = y`,
      `invariant pureInv = Set(1).size() > 0`,
      `observation pureObs = 1 > 0`,
    ]

    const [errors, suggestions] = checkMockedDefs(defs)

    assert.isEmpty(errors, `Should find no errors, found: ${[...errors.values()].map(quintErrorToString)}`)
    assert.deepEqual(suggestions.size, 0)
  })

  it('finds mode errors for invariants and observations without offering a fix that drops their role', () => {
    const defs = [`invariant inv = x' = 1`, `observation obs(p) = x > p`, `invariant eventually0 = always(x > 0)`]

    const [errors, _suggestions] = checkMockedDefs(defs)

    assert.deepEqual(
      [...errors.values()].map(e => [e.message, e.data]),
      [
        ["invariant operators may only read state variables, but operator `inv` updates variables 'x'.", {}],
        ['observation operators may not have parameters, but operator `obs` has 1 parameter.', {}],
        [
          "invariant operators may only read state variables, but operator `eventually0` performs temporal operations over variables 'x'.",
          {},
        ],
      ]
    )
  })

  it('points to nondet when exists over an action is used in an action', () => {
    const defs = [`action a = Set(1, 2).exists(i => x' = i)`]

    const [errors, _suggestions] = checkMockedDefs(defs)

    const messages = [...errors.values()].map(e => e.message)
    assert.deepEqual(messages, [
      'Using an action as an argument of `exists` is only allowed in temporal definitions, but it is used in action `a`. ' +
        'To pick a value non-deterministically in an action, use `nondet x = S.oneOf()` instead.',
    ])
  })

  it('finds mode errors for negating an action in an action', () => {
    const defs = [`action a = not(x' = 1)`]

    const [errors, _suggestions] = checkMockedDefs(defs)

    const messages = [...errors.values()].map(e => e.message)
    assert.deepEqual(messages, [
      'Using an action as an argument of `not` is only allowed in temporal definitions, but it is used in action `a`.',
    ])
  })

  it('finds mode errors for actions as arguments of other operators in actions', () => {
    const defs = [
      `action A = x' = 1`,
      `action a = Set(A).size() == 1`,
      `pure def myNot(b) = not(b)`,
      `action b = myNot(A)`,
    ]

    const [errors, _suggestions] = checkMockedDefs(defs)

    const messages = [...errors.values()].map(e => e.message)
    assert.sameMembers(messages, [
      'Using an action as an argument of `Set` is only allowed in temporal definitions, but it is used in action `a`.',
      'Using an action as an argument of `myNot` is only allowed in temporal definitions, but it is used in action `b`.',
    ])
  })

  it('finds mode errors for combining actions with `and` and `or` in actions', () => {
    const defs = [
      `action a = x > 0 and x' = 1`,
      `action b = x' = 1 or x' = 2`,
      // combining actions with `and` instead of `all`
      `action c(boolean: bool): bool = any { boolean and x' = x, not(boolean) and x' = x }`,
    ]

    const [errors, _suggestions] = checkMockedDefs(defs)

    const messages = [...errors.values()].map(e => e.message)
    assert.sameMembers(messages, [
      'Using an action as an argument of `and` is only allowed in temporal definitions, but it is used in action `a`. ' +
        'To combine actions, use `all { ... }` instead.',
      'Using an action as an argument of `or` is only allowed in temporal definitions, but it is used in action `b`. ' +
        'For alternative actions, use `any { ... }` instead.',
      'Using an action as an argument of `and` is only allowed in temporal definitions, but it is used in action `c`. ' +
        'To combine actions, use `all { ... }` instead.',
    ])
  })

  it('finds no errors for spec formulas combining actions with `and`', () => {
    const defs = [`action init = x' = 0`, `action step = x' = x + 1`, `temporal spec = init and always(step.orKeep(x))`]

    const [errors, _suggestions] = checkMockedDefs(defs)

    assert.isEmpty(errors, `Should find no errors, found: ${[...errors.values()].map(quintErrorToString)}`)
  })

  it('suggests temporal for temporal operators in actions', () => {
    const defs = [`action A = x' = 1`, `action a = A.orKeep(x)`]

    const [errors, _suggestions] = checkMockedDefs(defs)

    assert.deepEqual(
      [...errors.values()].map(e => e.data),
      [{ fix: { kind: 'replace', original: 'action', replacement: 'temporal' } }]
    )
  })

  it('finds no errors for actions as arguments of other operators in temporal definitions', () => {
    const defs = [
      `action A = x' = 1`,
      `pure def myNot(b) = not(b)`,
      `temporal t = always((((next(x) == 1) == A) and Set(A).size() == 1 and myNot(A)).orKeep(x))`,
    ]

    const [errors, _suggestions] = checkMockedDefs(defs)

    assert.isEmpty(errors, `Should find no errors, found: ${[...errors.values()].map(quintErrorToString)}`)
  })

  it('finds no errors for negating an action in a temporal definition', () => {
    const defs = [`action A(i) = x' = i`, `temporal t = always(Set(1, 2).forall(i => not(A(i))).orKeep(x))`]

    const [errors, _suggestions] = checkMockedDefs(defs)

    assert.isEmpty(errors, `Should find no errors, found: ${[...errors.values()].map(quintErrorToString)}`)
  })

  it('finds no errors for quantifying over an action in a temporal definition', () => {
    const defs = [`action A(i) = x' = i`, `temporal t = always(Set(1, 2).exists(i => A(i)).orKeep(x))`]

    const [errors, _suggestions] = checkMockedDefs(defs)

    assert.isEmpty(errors, `Should find no errors, found: ${[...errors.values()].map(quintErrorToString)}`)
  })

  it('finds no errors for pure defs passing an argument to not, exists or forall', () => {
    const defs = [
      `pure def myNot(b) = not(b)`,
      `pure def myExists(S, p) = S.exists(i => p(i))`,
      `pure def myForall(S, p) = S.forall(i => p(i))`,
    ]

    const [errors, suggestions] = checkMockedDefs(defs)

    assert.isEmpty(errors, `Should find no errors, found: ${[...errors.values()].map(quintErrorToString)}`)
    assert.deepEqual(suggestions.size, 0)
  })

  it('finds mode errors for def using next on a parameter', () => {
    const defs = [`def a(p) = next(p)`]

    const [errors, _suggestions] = checkMockedDefs(defs)

    assert.deepEqual(
      [...errors.values()].map(e => e.data),
      [{ fix: { kind: 'replace', original: 'def', replacement: 'temporal' } }]
    )
  })

  it('finds no errors for pure def using polymorphic operator', () => {
    const defs = [`pure def a(p) = if (not(p > 1)) p else p + 1`]

    const [errors, suggestions] = checkMockedDefs(defs)

    assert.isEmpty(errors, `Should find no errors, found: ${[...errors.values()].map(quintErrorToString)}`)
    assert.deepEqual(suggestions.size, 0)
  })

  it('finds suggestions for def with action annotation', () => {
    const defs = ['action a(p) = x + p']

    const [errors, suggestions] = checkMockedDefs(defs)

    assert.isEmpty(errors, `Should find no errors, found: ${[...errors.values()].map(quintErrorToString)}`)
    assert.sameDeepMembers([...suggestions.entries()], [[13n, 'def']])
  })

  it('finds mode errors between pureval and val', () => {
    const defs = ['pure val v = x + 1']

    const [errors, _suggestions] = checkMockedDefs(defs)

    assert.sameDeepMembers(
      [...errors.entries()],
      [
        [
          11n,
          {
            message:
              "pure val operators may not interact with state variables, but operator `v` reads variables 'x'. Use val instead.",
            code: 'QNT200',
            reference: 11n,
            data: { fix: { kind: 'replace', original: 'pure val', replacement: 'val' } },
          },
        ],
      ]
    )
  })

  it('finds suggestions for pure val with val annotation', () => {
    const defs = ['val a = 1']

    const [errors, suggestions] = checkMockedDefs(defs)

    assert.isEmpty(errors, `Should find no errors, found: ${[...errors.values()].map(quintErrorToString)}`)
    assert.sameDeepMembers([...suggestions.entries()], [[9n, 'pureval']])
  })

  it('finds mode errors between puredef and def', () => {
    const defs = ['pure def f(p) = not(y)']

    const [errors, _suggestions] = checkMockedDefs(defs)

    assert.sameDeepMembers(
      [...errors.entries()],
      [
        [
          12n,
          {
            message:
              "pure def operators may not interact with state variables, but operator `f` reads variables 'y'. Use def instead.",
            code: 'QNT200',
            reference: 12n,
            data: { fix: { kind: 'replace', original: 'pure def', replacement: 'def' } },
          },
        ],
      ]
    )
  })

  it('finds suggestions for pure def with def annotation', () => {
    const defs = ['def a(p) = p']

    const [errors, suggestions] = checkMockedDefs(defs)

    assert.isEmpty(errors, `Should find no errors, found: ${[...errors.values()].map(quintErrorToString)}`)
    assert.sameDeepMembers([...suggestions.entries()], [[11n, 'puredef']])
  })

  it('finds mode errors between val and temporal', () => {
    const defs = ['pure val v = always(x > 5)']

    const [errors, _suggestions] = checkMockedDefs(defs)

    assert.sameDeepMembers(
      [...errors.entries()],
      [
        [
          12n,
          {
            message:
              "pure val operators may not interact with state variables, but operator `v` performs temporal operations over variables 'x'. Use temporal instead.",
            code: 'QNT200',
            reference: 12n,
            data: { fix: { kind: 'replace', original: 'pure val', replacement: 'temporal' } },
          },
        ],
      ]
    )
  })

  it('finds errors when an instance override is not pure', () => {
    const defs = ['import A(c = x) as A1']

    const [errors, _suggestions] = checkMockedDefs(defs)

    assert.sameDeepMembers(
      [...errors.entries()],
      [
        [
          8n,
          {
            message: "Instance overrides must be pure, but the value for c reads variables 'x'",
            code: 'QNT201',
            reference: 8n,
            data: {},
          },
        ],
      ]
    )
  })

  it('allows operators as override values', () => {
    const defs = ['def f(p) = p + 1', 'import A(c = f) as A1']

    const [errors, _suggestions] = checkMockedDefs(defs)

    assert.isEmpty(errors, `Should find no errors, found: ${[...errors.values()].map(quintErrorToString)}`)
  })

  it('finds errors in nested definitions', () => {
    const defs = ['pure val a = { val m = x + 1 { m } }']

    const [errors, _suggestions] = checkMockedDefs(defs)

    assert.sameDeepMembers(
      [...errors.entries()],
      [
        [
          14n,
          {
            message:
              "pure val operators may not interact with state variables, but operator `a` reads variables 'x'. Use val instead.",
            code: 'QNT200',
            reference: 14n,
            data: { fix: { kind: 'replace', original: 'pure val', replacement: 'val' } },
          },
        ],
      ]
    )
  })

  it('finds no error with proper high order operators', () => {
    const defs = ['pure def c(p, f) = Set(p).map(f)']

    const [errors, suggestions] = checkMockedDefs(defs)

    assert.isEmpty(errors, `Should find no errors, found: ${[...errors.values()].map(quintErrorToString)}`)
    assert.deepEqual(suggestions.size, 0)
  })

  it('keeps track of parameters in nested definitions', () => {
    const defs = ['pure def f(p) = { pure def m(q) = p + 1 { m(1) } }']

    const [errors, suggestions] = checkMockedDefs(defs)

    assert.isEmpty(errors, `Should find no errors, found: ${[...errors.values()].map(quintErrorToString)}`)
    assert.deepEqual(suggestions.size, 0)
  })

  it('finds correct equalities between entity unions (#808)', () => {
    const defs = ['pure def foo(s: Set[int]): bool = { tuples(s, s).forall( ((a,b)) => (a + b).in(s)) }']

    const [errors, suggestions] = checkMockedDefs(defs)

    assert.isEmpty(errors, `Should find no errors, found: ${[...errors.values()].map(quintErrorToString)}`)
    assert.deepEqual(suggestions.size, 0)
  })

  it('complains about parameters on pure val vs pure def', () => {
    const defs = ['pure val foo(p) = p + 1']

    const [errors, _suggestions] = checkMockedDefs(defs)

    assert.sameDeepMembers(
      [...errors.entries()],
      [
        [
          13n,
          {
            message:
              'pure val operators may not have parameters, but operator `foo` has 1 parameter. Use pure def instead.',
            code: 'QNT200',
            reference: 13n,
            data: { fix: { kind: 'replace', original: 'pure val', replacement: 'pure def' } },
          },
        ],
      ]
    )
  })

  it('complains about parameters on val vs def', () => {
    const defs = ['val foo(p) = p + 1']

    const [errors, _suggestions] = checkMockedDefs(defs)

    assert.sameDeepMembers(
      [...errors.entries()],
      [
        [
          13n,
          {
            message: 'val operators may not have parameters, but operator `foo` has 1 parameter. Use def instead.',
            code: 'QNT200',
            reference: 13n,
            data: { fix: { kind: 'replace', original: 'val', replacement: 'def' } },
          },
        ],
      ]
    )
  })

  it('prioritizes messages about effects over parameters', () => {
    const defs = ['pure val foo(p) = p + x']

    const [errors, _suggestions] = checkMockedDefs(defs)

    assert.sameDeepMembers(
      [...errors.entries()],
      [
        [
          13n,
          {
            message:
              "pure val operators may not interact with state variables, but operator `foo` reads variables 'x'. Use def instead.",
            code: 'QNT200',
            reference: 13n,
            data: { fix: { kind: 'replace', original: 'pure val', replacement: 'def' } },
          },
        ],
      ]
    )
  })

  it('rejects overly strict modes when parameter effects unify with concrete state variables (#1934)', () => {
    const defs = [
      'type T = | A(int) | B(int)',
      "pure def inAny(p) = any { p, x' = 1 }",
      "pure def inIf(c, p) = if (c) p else x' = 1",
      "def inThen(p) = p.then(x' = 1)",
      "pure def inMatch(v, p) = match v { | A(_) => p | B(_) => x' = 1 }",
      "pure def inNotAny(p) = not(any { p, x' = 1 })",
      'pure def inHigherOrder(f) = f(x) + x',
    ]

    const [errors, _suggestions] = checkMockedDefs(defs)

    const messages = [...errors.values()].map(e => e.message)
    assert.sameMembers(messages, [
      "pure def operators may not interact with state variables, but operator `inAny` updates variables 'x'. Use action instead.",
      "pure def operators may not interact with state variables, but operator `inIf` updates variables 'x'. Use action instead.",
      "def operators may only read state variables, but operator `inThen` updates variables 'x'. Use action instead.",
      "pure def operators may not interact with state variables, but operator `inMatch` updates variables 'x'. Use action instead.",
      'Using an action as an argument of `not` is only allowed in temporal definitions, but it is used in pure def `inNotAny`.',
      "pure def operators may not interact with state variables, but operator `inHigherOrder` reads variables 'x'. Use def instead.",
    ])
  })

  it('keeps action, def, and temporal modes without suggesting stricter modes when parameter effects unify with concrete state variables (#1934)', () => {
    const defs = [
      "action inAny(p) = any { p, x' = 1 }",
      "action inIf(c, p) = if (c) p else x' = 1",
      "action inThen(p) = p.then(x' = 1)",
      "temporal inNotAny(p) = not(any { p, x' = 1 })",
      'def inHigherOrder(f) = f(x) + x',
      'pure def pureBranch(c, a, b) = if (c) a else b',
    ]

    const [errors, suggestions] = checkMockedDefs(defs)

    assert.isEmpty(errors, `Should find no errors, found: ${[...errors.values()].map(quintErrorToString)}`)
    assert.deepEqual(suggestions.size, 0)
  })
})
