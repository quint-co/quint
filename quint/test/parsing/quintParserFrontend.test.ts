import { describe, it } from 'mocha'
import { assert } from 'chai'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import JSONbig from 'json-bigint'
import {
  compactSourceMap,
  parse,
  parsePhase1fromText,
  parsePhase2sourceResolution,
  parsePhase3importAndNameResolution,
  parsePhase4toposort,
} from '../../src/parsing/quintParserFrontend'
import { analyzeModules } from '../../src/quintAnalyzer'
import { lf } from 'eol'
import { newIdGenerator } from '../../src/idGenerator'
import { collectIds, parseMockedModule } from '../util'
import { fileSourceResolver } from '../../src/parsing/sourceResolver'
import { mkErrorMessage } from '../../src/cliHelpers'
import { QuintError, isDef } from '../../src'

// the name that we are using by default
const defaultSourceName = 'moduleName'

// read a Quint file from the test data directory
function readQuint(name: string): string {
  const p = resolve(__dirname, '../../testFixture', name + '.qnt')
  const content = readFileSync(p).toString('utf8')
  return lf(content)
}

// read the expected JSON outcome from the test data directory
function readJson(name: string): any {
  const p = resolve(__dirname, '../../testFixture', name + '.json')
  return JSONbig.parse(readFileSync(p).toString('utf8'))
}

// parse the text and return all parse errors (of phase 1)
function parseErrorsFrom(sourceName: string, code: string): QuintError[] {
  const gen = newIdGenerator()
  return parsePhase1fromText(gen, code, sourceName).errors
}

// read the Quint file and the expected JSON, parse and compare the results
function parseAndCompare(artifact: string): void {
  // read the expected result as JSON
  const expected = readJson(artifact)
  // We're not interested in testing the contents of the table here
  delete expected.table
  // Nor in the reason for a failure, which the CLI adds to --out and the phases below don't produce
  delete expected.message
  let outputToCompare

  // read the input from the data directory and parse it
  const gen = newIdGenerator()
  const basepath = resolve(__dirname, '../../testFixture')
  const resolver = fileSourceResolver(new Map(), (path: string) => {
    // replace the absolute path with a generic mocked path,
    // so the same fixtures work across different setups
    return path.replace(basepath, 'mocked_path/testFixture')
  })
  const mainPath = resolver.lookupPath(basepath, `${artifact}.qnt`)
  const phase1Result = parsePhase1fromText(gen, readQuint(artifact), mainPath.toSourceName())
  const phase2Result = parsePhase2sourceResolution(gen, resolver, mainPath, phase1Result)

  const phase3Result = parsePhase3importAndNameResolution(phase2Result)
  const { modules, sourceMap, errors } = parsePhase4toposort(phase3Result)

  if (errors.length === 0) {
    // Only check source map if there are no errors. Otherwise, ids generated for error nodes might be missing from the
    // actual modules
    const expectedIds = modules.flatMap(m => collectIds(m)).sort()
    assert.sameDeepMembers([...sourceMap.keys()].sort(), expectedIds, 'expected source map to contain all ids')
    const expectedSourceMap = readJson(`${artifact}.map`)
    const sourceMapResult = JSONbig.parse(JSONbig.stringify(compactSourceMap(sourceMap)))

    assert.deepEqual(sourceMapResult, expectedSourceMap, 'expected source maps to be equal')
  }
  // All phases succeeded, check that the module is correctly output
  outputToCompare = {
    stage: 'parsing',
    warnings: [],
    modules: modules,
    errors: errors.map(mkErrorMessage(sourceMap)),
  }

  // run it through stringify-parse to obtain the same json (due to bigints)
  const reparsedResult = JSONbig.parse(JSONbig.stringify(outputToCompare))
  // compare the JSON trees
  assert.deepEqual(reparsedResult, expected, 'expected --out data to be equal')
}

describe('parsing', () => {
  it('parses empty module', () => {
    const result = parsePhase1fromText(
      newIdGenerator(),
      readQuint('_0001emptyModule'),
      'mocked_path/testFixture/_0001emptyModule.qnt'
    )
    const module = { id: 1n, name: 'empty', declarations: [] }
    assert.deepEqual(result.modules[0], module)
  })

  // Regression test for https://github.com/quint-co/quint/issues/2013
  it('parses a doc comment immediately before the closing brace of a module', () => {
    const code = `module test {
  var b: bool
  action init = { b' = true }
  action step = all { b' = not(b) }
  /// some doccomment message
}
`
    const result = parsePhase1fromText(newIdGenerator(), code, defaultSourceName)
    assert.deepEqual(result.errors, [])
    assert.lengthOf(result.modules, 1)

    const parsed = result.modules[0]
    assert.equal(parsed.name, 'test')
    assert.notProperty(parsed, 'doc')
    assert.deepEqual(
      parsed.declarations.map(decl => (isDef(decl) ? decl.name : decl.kind)),
      ['b', 'init', 'step']
    )
    for (const decl of parsed.declarations) {
      assert.notProperty(decl, 'doc')
    }
  })

  it('parses an empty module that contains only a doc comment', () => {
    const code = `module empty {
  /// only a doc comment
}
`
    const result = parsePhase1fromText(newIdGenerator(), code, defaultSourceName)
    assert.deepEqual(result.errors, [])
    assert.lengthOf(result.modules, 1)
    assert.equal(result.modules[0].name, 'empty')
    assert.deepEqual(result.modules[0].declarations, [])
    assert.notProperty(result.modules[0], 'doc')
  })

  it('keeps module and declaration docs when a module ends with a doc comment', () => {
    const code = `/// module doc
module test {
  /// declaration doc
  var b: bool

  /// first trailing line
  /// second trailing line
}
`
    const result = parsePhase1fromText(newIdGenerator(), code, defaultSourceName)
    assert.deepEqual(result.errors, [])
    assert.lengthOf(result.modules, 1)

    const parsed = result.modules[0]
    assert.equal(parsed.doc, 'module doc')
    assert.lengthOf(parsed.declarations, 1)
    const decl = parsed.declarations[0]
    assert.isTrue(isDef(decl))
    if (isDef(decl)) {
      assert.equal(decl.name, 'b')
      assert.equal(decl.doc, 'declaration doc')
    }
  })

  it('still reports other syntax errors when a module ends with a doc comment', () => {
    const code = `module test {
  const broken
  /// trailing doc
}
`
    const errors = parseErrorsFrom(defaultSourceName, code)
    assert.isAtLeast(errors.length, 1)
    assert.equal(errors[0].code, 'QNT000')
    assert.notInclude(errors[0].message, 'DOCCOMMENT')
  })

  // Accepting trailing doc comments must not make the parser give up on the
  // whole module when a syntax error follows a doc comment.
  it('recovers from syntax errors that follow a doc comment', () => {
    const code = `module test {
  /// doc
  vall x = 3
  val ok = 1
  /// doc2
  vall z = 4
  val w = 2
  /// trailing doc
}
`
    const result = parsePhase1fromText(newIdGenerator(), code, defaultSourceName)
    assert.deepEqual(
      result.errors.map(e => [e.code, e.message.split(' expecting')[0]]),
      [
        ['QNT000', "extraneous input 'vall'"],
        ['QNT000', "extraneous input 'vall'"],
      ]
    )
    // The parser recovers inside the module, so later declarations are kept
    assert.lengthOf(result.modules, 1)
    assert.deepEqual(
      result.modules[0].declarations.map(decl => (isDef(decl) ? [decl.name, decl.doc] : decl.kind)),
      [
        ['ok', 'doc'],
        ['w', 'doc2'],
      ]
    )
  })

  it('reports a missing closing brace after trailing doc comments', () => {
    const code = `module test {
  val y = 1
  /// doc
`
    const errors = parseErrorsFrom(defaultSourceName, code)
    assert.lengthOf(errors, 1)
    assert.equal(errors[0].code, 'QNT000')
    assert.match(errors[0].message, /^extraneous input '<EOF>' expecting \{'}'/)
  })

  it('attaches doc comments to the next declaration', () => {
    const code = `module test {
  /// doc of x
  val x = 1

  /// first line of y
  /// second line of y
  val y = 2
  val z = 3
}
`
    const result = parsePhase1fromText(newIdGenerator(), code, defaultSourceName)
    assert.deepEqual(result.errors, [])
    assert.deepEqual(
      result.modules[0].declarations.map(decl => (isDef(decl) ? [decl.name, decl.doc] : decl.kind)),
      [
        ['x', 'doc of x'],
        ['y', 'first line of y\nsecond line of y'],
        ['z', undefined],
      ]
    )
  })

  it('parses SuperSpec', () => {
    const result = parsePhase1fromText(
      newIdGenerator(),
      readQuint('SuperSpec'),
      'mocked_path/testFixture/SuperSpec.qnt'
    )
    assert.deepEqual(result.errors, [])
  })

  it('parses SuperSpec correctly', () => {
    parseAndCompare('SuperSpec')
  })

  it('parses out of order definitions', () => {
    parseAndCompare('_0099unorderedDefs')
  })

  it('parses sum types', () => {
    parseAndCompare('_1043sumTypeDecl')
  })

  it('parses polymorphic type declarations', () => {
    parseAndCompare('_1045polymorphicTypeDecl')
  })

  it('parses match expressions', () => {
    parseAndCompare('_1044matchExpression')
  })

  it('parses tuple destructuring', () => {
    const gen = newIdGenerator()
    const result = parsePhase1fromText(gen, readQuint('_1080tupleDestructuring'), defaultSourceName)
    assert.isEmpty(result.errors, 'expected no parse errors')
  })

  it('parses record destructuring', () => {
    const gen = newIdGenerator()
    const result = parsePhase1fromText(gen, readQuint('_1090recordDestructuring'), defaultSourceName)
    assert.isEmpty(result.errors, 'expected no parse errors')
  })
})

// instead of testing how errors are produced in json,
// we only test the error messages
describe('syntax errors', () => {
  it('unbalanced module definition', () => {
    const code = 'module empty {'
    const errors = parseErrorsFrom(defaultSourceName, code)
    assert.equal(errors.length, 1)
    assert.equal(
      errors[0].message,
      `mismatched input '<EOF>' expecting {'}', 'const', 'var', 'assume', 'val', 'pure', 'type', 'def', 'action', 'run', 'temporal', 'nondet', 'import', 'export', 'invariant', 'observation', DOCCOMMENT}`
    )
    assert.equal(errors[0].code, 'QNT000')
  })

  it('something unexpected in a module definition', () => {
    const code = 'module empty { something }'
    const errors = parseErrorsFrom(defaultSourceName, code)
    assert.equal(errors.length, 1)
    assert.equal(
      errors[0].message,
      `extraneous input 'something' expecting {'}', 'const', 'var', 'assume', 'val', 'pure', 'type', 'def', 'action', 'run', 'temporal', 'nondet', 'import', 'export', 'invariant', 'observation', DOCCOMMENT}`
    )
    assert.equal(errors[0].code, 'QNT000')
  })

  it('error in a constant definition', () => {
    const code = 'module err { const broken }'
    const errors = parseErrorsFrom(defaultSourceName, code)
    assert.equal(errors.length, 1)
    assert.equal(errors[0].message, `mismatched input '}' expecting {':', '::'}`)
    assert.equal(errors[0].code, 'QNT000')
  })

  it('error on unexpected symbol after expression', () => {
    // syntax error on: p !! name
    const code = 'module unexpectedExpr { def access(p) = p !! name }'
    const errors = parseErrorsFrom(defaultSourceName, code)
    assert.isAtLeast(errors.length, 1)
    assert.equal(errors[0].message, `token recognition error at: '!!'`)
    assert.equal(errors[0].code, 'QNT000')
  })

  it('error on unexpected token', () => {
    // ~ is an unexpected token
    const code = 'module unexpectedToken { def access(p) = { p ~ name } }'
    const errors = parseErrorsFrom(defaultSourceName, code)
    assert.isAtLeast(errors.length, 1)
    assert.equal(errors[0].message, `token recognition error at: '~'`)
    assert.equal(errors[0].code, 'QNT000')
  })

  it('error on unexpected hash', () => {
    // # is an unexpected token
    const code = 'module unexpectedToken { def access(p) = { p # name } }'
    const errors = parseErrorsFrom(defaultSourceName, code)
    assert.isAtLeast(errors.length, 1)
    assert.equal(errors[0].message, `token recognition error at: '# '`)
    assert.equal(errors[0].code, 'QNT000')
  })

  it('error on unexpected hashbang', () => {
    // hashbang '#!' is only valid at the beginning of a file
    const code = 'module unexpectedToken { def access(p) = { p #! name } }'
    const errors = parseErrorsFrom(defaultSourceName, code)
    assert.isAtLeast(errors.length, 1)
    assert.equal(errors[0].message, `token recognition error at: '#! name } }'`)
    assert.equal(errors[0].code, 'QNT000')
  })

  it('error on multiple hashbangs', () => {
    // only a single hashbang '#!' is valid at the beginning of a file
    const code = '#!foo\n#!bar\nmodule unexpectedToken { def access = { true } }'
    const errors = parseErrorsFrom(defaultSourceName, code)
    assert.isAtLeast(errors.length, 1)
    assert.equal(errors[0].message, `extraneous input '#!bar\\n' expecting {'module', DOCCOMMENT}`)
    assert.equal(errors[0].code, 'QNT000')
  })

  it('error on unexpected token "="', () => {
    // "=" is unexpected
    const code = 'module unexpectedEq { val errorHere = x = 1 }'
    const errors = parseErrorsFrom(defaultSourceName, code)
    assert.equal(errors.length, 1)
    assert.equal(errors[0].message, `unexpected '=', did you mean '=='?`)
    assert.equal(errors[0].code, 'QNT006')
  })

  it('error on hanging operator name', () => {
    // the keyword cardinality is hanging
    const code = 'module hangingCardinality { def one(S) = { S cardinality } }'
    const errors = parseErrorsFrom(defaultSourceName, code)
    assert.isAtLeast(errors.length, 1)
    assert.equal(
      errors[0].message,
      `extraneous input '(' expecting {'}', 'const', 'var', 'assume', 'val', 'pure', 'type', 'def', 'action', 'run', 'temporal', 'nondet', 'import', 'export', 'invariant', 'observation', DOCCOMMENT}`
    )
    assert.equal(errors[0].code, 'QNT000')
  })

  it('error on double spread', () => {
    const code = `module spreadError {
  val rec = { a: 1, b: true }
  val errorRec = { ...rec, ...rec }
  }`
    const errors = parseErrorsFrom(defaultSourceName, code)
    assert.equal(errors.length, 1)
    assert.equal(errors[0].message, '... may be used once in { ...record, <fields> }')
    assert.equal(errors[0].code, 'QNT012')
  })

  it('error on single quotes in import', () => {
    // we should use double quotes
    const code = `module singleQuotes {  import I.* from './_1025importeeWithError' }`
    const errors = parseErrorsFrom(defaultSourceName, code)
    assert.isAtLeast(errors.length, 1)
    assert.equal(errors[0].message, `mismatched input ''' expecting STRING`)
    assert.equal(errors[0].code, 'QNT000')
  })

  it('error on type declarations with undeclared variables', () => {
    const code = `module singleQuotes {  type T = (List[a], Set[b]) }`
    const [error] = parseErrorsFrom(defaultSourceName, code)
    assert.deepEqual(error.code, 'QNT014')
    assert.deepEqual(
      error.message,
      `the type variables a, b are unbound.
E.g., in

   type T = List[a]

type variable 'a' is unbound. To fix it, write

   type T[a] = List[a]`
    )
  })

  it('error on type declarations with undeclared variables', () => {
    const code = `module mapSyntax { type WrongMap = Map[int, str] }`
    const [error] = parseErrorsFrom(defaultSourceName, code)
    assert.deepEqual(error.code, 'QNT015')
    assert.deepEqual(error.message, `Use 'int -> str' instead of 'Map[int, str]' for map types`)
    assert.deepEqual(error.data?.fix, {
      kind: 'replace',
      original: 'Map[int, str]',
      replacement: 'int -> str',
    })
  })

  it('error on using reserved keywords', () => {
    const code = `module reservedKeyword { type Reserved = { and: int, export: bool } }`
    const [error1, error2] = parseErrorsFrom(defaultSourceName, code)
    assert.deepEqual(error1.code, 'QNT008')
    assert.deepEqual(error1.message, `Reserved keyword 'and' cannot be used as an identifier.`)
    assert.deepEqual(error2.code, 'QNT008')
    assert.deepEqual(error2.message, `Reserved keyword 'export' cannot be used as an identifier.`)
  })

  it('error on duplicate record fields', () => {
    const code = `module duplicateFields { val a = { foo: 1, foo: 2 } }`
    const errors = parseErrorsFrom(defaultSourceName, code)
    assert.equal(errors.length, 1)
    assert.equal(errors[0].code, 'QNT016')
    assert.equal(errors[0].message, 'Field foo cannot be defined more than once')
  })

  it('error on duplicate record fields with spread operator', () => {
    const code = `module duplicateFields { val a = {foo: 1, bar: 2} val b = {...a, bar: 2, bar: 3 } }`
    const errors = parseErrorsFrom(defaultSourceName, code)
    assert.equal(errors.length, 1)
    assert.equal(errors[0].code, 'QNT016')
    assert.equal(errors[0].message, 'Field bar cannot be defined more than once')
  })

  it('error on multiple duplicated record fields', () => {
    const code = `module duplicateFields { val a = {foo: 1, bar: 2, foo: 1, bar: 2} }`
    const errors = parseErrorsFrom(defaultSourceName, code)
    assert.equal(errors.length, 1)
    assert.equal(errors[0].code, 'QNT016')
    assert.equal(errors[0].message, 'Fields foo, bar cannot be defined more than once')
  })

  it('error on an invariant or observation that is not at the top level', () => {
    const code = `module nested { val a = { invariant b = true b } val c = { observation d = true d } }`
    const errors = parseErrorsFrom(defaultSourceName, code)
    assert.deepEqual(
      errors.map(e => [e.code, e.message]),
      [
        ['QNT017', `'invariant' definitions must be at the top level of a module`],
        ['QNT017', `'observation' definitions must be at the top level of a module`],
      ]
    )
  })
})

describe('invariant and observation definitions', () => {
  it('are parsed with their qualifiers', () => {
    const { modules } = parseMockedModule(`module A { var x: int  invariant inv = x >= 0  observation obs = x == 2 }`)
    assert.sameDeepMembers(
      modules[0].declarations.flatMap(d => (isDef(d) && d.kind === 'def' ? [[d.qualifier, d.name]] : [])),
      [
        ['invariant', 'inv'],
        ['observation', 'obs'],
      ]
    )
  })

  it('leave invariant and observation available as identifiers', () => {
    const { modules } = parseMockedModule(
      `module A { val invariant = 1  val observation = { invariant: 2, observation: 3 }  val sum = invariant + observation.observation }`
    )
    assert.deepEqual(
      modules[0].declarations.flatMap(d => (isDef(d) && d.kind === 'def' ? [[d.qualifier, d.name]] : [])),
      [
        ['val', 'invariant'],
        ['val', 'observation'],
        ['val', 'sum'],
      ]
    )
  })
})

// Test the JSON error output. Most of the tests here should migrate to the
// above test suite called 'syntax errors' or other test suites for the later
// phases. It is sufficient to have a few tests that compare JSON. For the
// rest, we are interested in checking the error messages, not the JSON files.
describe('parse errors', () => {
  it('error on unresolved name', () => {
    parseAndCompare('_1010undefinedName')
  })

  it('error on unresolved scoped name', () => {
    parseAndCompare('_1011nameOutOfScope')
  })

  it('error on unresolved type alias', () => {
    parseAndCompare('_1012unknownType')
  })

  it('error on unresolved type alias inside let', () => {
    parseAndCompare('_1013unknownTypeLetIn')
  })

  it('error on conflicting names', () => {
    parseAndCompare('_1014conflictingNames')
  })

  it('parses single import from ', () => {
    parseAndCompare('_1021importee1')
  })

  it('parses import from transtively', () => {
    parseAndCompare('_1020importFrom')
  })

  it('errors on incorrect import', () => {
    parseAndCompare('_1023importFromUnresolved')
  })

  it('errors on cyclic imports', () => {
    parseAndCompare('_1026importCycleA')
  })

  it('a module with a constant', () => {
    parseAndCompare('_1030const')
  })

  it('an instance', () => {
    parseAndCompare('_1031instance')
  })

  it('docstrings', () => {
    parseAndCompare('_1032docstrings')
  })

  // The test below needs a fix, see:
  //
  // https://github.com/informalsystems/quint/issues/378
  //it('error on top-level nondet', () => {
  //  parseAndCompare('_1015noToplevelNondet')
  //})

  it('error on overriding values that are not constants', () => {
    parseAndCompare('_1016nonConstOverride')
  })

  it('success on keywords that are allowed as identifiers', () => {
    parseAndCompare('_1017keywordsAsIdentifiers')
  })

  it('error on cyclic definitions', () => {
    parseAndCompare('_0100cyclicDefs')
  })

  it('error on accidental recursion', () => {
    parseAndCompare('_0101noRecursion')
  })

  it('errors on invalid record fields', () => {
    parseAndCompare('_1042qualifiersInRecordsFieldsError')
  })

  it('error on map syntax', () => {
    parseAndCompare('_1070mapSyntax')
  })
})

// Regression tests for https://github.com/quint-co/quint/issues/1488
describe('instance overrides with sum-type constructors (#1488)', () => {
  function parseAndAnalyze(code: string) {
    const gen = newIdGenerator()
    const mainPath = fileSourceResolver().lookupPath('/', 'test.qnt')
    const parsed = parse(gen, 'test.qnt', mainPath, code)
    if (parsed.errors.length > 0) {
      return { parseErrors: parsed.errors, analysisErrors: [] }
    }
    const [analysisErrors] = analyzeModules(parsed.table, parsed.modules)
    return { parseErrors: parsed.errors, analysisErrors }
  }

  it('allows instantiating a constant with a nullary sum-type constructor from the same module', () => {
    const code = `module const_msg {
      const MSG: Msg
      type Msg = Foo | Bar
    }
    module MC {
      import const_msg(MSG = Foo).*
    }`
    const { parseErrors, analysisErrors } = parseAndAnalyze(code)
    assert.isEmpty(parseErrors)
    assert.isEmpty(analysisErrors)
  })

  it('allows instantiating a constant with a payload or polymorphic sum-type constructor', () => {
    const code = `module const_msg {
      const MSG: Msg
      const OPT: Option[int]
      type Msg = Foo(int) | Bar
      type Option[a] = Some(a) | None
      val x = MSG
      val o = OPT
    }
    module MC {
      import const_msg(MSG = Foo(1), OPT = Some(2)).*
      val y = x
    }`
    const { parseErrors, analysisErrors } = parseAndAnalyze(code)
    assert.isEmpty(parseErrors)
    assert.isEmpty(analysisErrors)
  })

  it('allows qualified instantiation and multiple independent instances with sum-type constructors', () => {
    const code = `module const_msg {
      const MSG: Msg
      type Msg = Foo(int) | Bar
      val isBar = MSG == Bar
    }
    module MC {
      import const_msg(MSG = C1::Foo(1)) as C1
      import const_msg(MSG = C2::Bar) as C2
      val b1 = C1::isBar
      val b2 = C2::isBar
    }`
    const { parseErrors, analysisErrors } = parseAndAnalyze(code)
    assert.isEmpty(parseErrors)
    assert.isEmpty(analysisErrors)
  })

  it('allows let-bound values and type annotations inside an instance override', () => {
    const code = `module const_msg {
      const MSG: Msg
      type Msg = Foo(int) | Bar
      val x = MSG
    }
    module MC {
      import const_msg(MSG = val m: Msg = Foo(7) { m }).*
      val y = x
    }`
    const { parseErrors, analysisErrors } = parseAndAnalyze(code)
    assert.isEmpty(parseErrors)
    assert.isEmpty(analysisErrors)
  })

  it('allows an override referencing a helper from another module that instantiates the same module', () => {
    const code = `module A {
      type Msg = Foo | Bar
      const M: Msg
    }
    module W {
      import A(M = P::Foo) as P
      pure val w = P::Bar
    }
    module MC {
      import W.*
      import A(M = w).*
      val ok = M == Bar
    }`
    const { parseErrors, analysisErrors } = parseAndAnalyze(code)
    assert.isEmpty(parseErrors)
    assert.isEmpty(analysisErrors)
  })

  it('preserves typechecking for exported sibling instances', () => {
    const code = `module B {
      const K: int
      pure val Z = K + 1
    }
    module A {
      const N: int
      import B(K = N) as b1
      import B(K = 3) as b2
      export b1
      export b2
      val r = N
    }
    module MC {
      import A(N = b2::Z).*
    }`
    const { parseErrors, analysisErrors } = parseAndAnalyze(code)
    assert.isEmpty(parseErrors)
    assert.isEmpty(analysisErrors)
  })

  it('still reports QNT099 on direct, indirect, and overlapping-import cyclic overrides', () => {
    const cases = [
      `module A { const N: int }
       module MC { import A(N = N).* }`,
      `module A { const N: int }
       module MC { import A(N = A1::N) as A1 }`,
      `module A { const N: int }
       module MC { import A(N = N).*  import A.N  val v = N == 1 }`,
      `module A { const N: int  pure val Y = N + 1 }
       module MC { import A(N = Y).*  import A.Y }`,
      `module A { const N: int  pure val Y = N + 1 }
       module MC { import A(N = Y).* }`,
      `module const_msg {
         const MSG: Msg
         type Msg = Foo(int) | Bar
         pure val N = match MSG { Foo(x) => x | Bar => 0 }
       }
       module MC { import const_msg(MSG = Foo(N)).* }`,
      `module A { const N: int  pure val Y = N + 1 }
       module MC { pure val myN = Y  import A(N = myN).* }`,
      `module A {
         type Msg = Foo(int) | Bar
         const X: int
         const Y: Msg
       }
       module MC {
         import A(X = 1, Y = P::Bar) as P
         import A(X = 10, Y = Q::Foo(P::X)) as Q
       }`,
      `module A {
         type Msg = Foo | Bar
         const M: Msg
       }
       module MC {
         import A(M = P::Foo) as P
         import A(M = P::Bar) as Q
       }`,
      `module A {
         type Msg = Foo | Bar
         const M: Msg
       }
       module MC {
         pure val p = Q::Foo
         pure val q = P::Bar
         import A(M = p) as P
         import A(M = q) as Q
       }`,
      `module A {
         type Msg = Foo | Bar
         const M: Msg
       }
       module B {
         const K: int
         val out = K
       }
       module MC {
         pure val k = match P::Foo { Foo => 1 | Bar => 0 }
         import B(K = k) as J
         pure val m = if (J::out == 1) P::Foo else P::Bar
         import A(M = m) as P
       }`,
      `module A {
         type Msg = Foo | Bar
         const X: int
         const M: Msg
       }
       module MC {
         pure val p = Q::Bar
         import A(X = 1, M = p) as P
         import A(X = 10, M = Q::Foo) as Q
       }`,
      `module A {
         const N: int
         const M: Msg
         type Msg = Foo | Bar
       }
       module MC {
         import A(N = 1, M = P::Bar) as P
         pure val h = Foo
         import A(N = 2, M = h).*
         import A.N
         val result = (P::N, h, N)
       }`,
    ]

    cases.forEach(code => {
      assert.include(
        parseAndAnalyze(code).parseErrors.map(e => e.code),
        'QNT099',
        `Expected QNT099 for:\n${code}`
      )
    })
  })
})
