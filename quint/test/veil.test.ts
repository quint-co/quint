import { after, before, describe, it } from 'mocha'
import { assert } from 'chai'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'fs'
import { tmpdir } from 'os'
import { basename, delimiter, dirname, join } from 'path'
import {
  OUTPUT_KEPT,
  OutputCollector,
  builtBinary,
  check,
  checkerArgs,
  checkerDir,
  checkerSource,
  checkersKept,
  elanEnv,
  ensureVeil,
  findElan,
  inductionSource,
  installChecker,
  leanSourcesDir,
  moduleSource,
  proofModulesName,
  pruneCheckers,
  run,
  specModuleName,
  symbolicSource,
  synthesisSource,
  veilStatus,
  workspaceDir,
} from '../src/veil'
import { readOutcome } from '../src/veilItf'

const fixtures = join(__dirname, '..', 'testFixture', 'veil')

describe("the Lean file that builds a spec's checker", () => {
  const source = checkerSource(
    '/tmp/a "quoted" dir/spec.json',
    '/tmp/a "quoted" dir/variables.json',
    'two_phase_commit_3',
    'invariants',
    []
  )

  it('loads the spec as it runs, stating only the invariants the compiled spec lists', () => {
    assert.include(source, 'quint_module "/tmp/a \\"quoted\\" dir/spec.json" (declared := false)')
    assert.notInclude(source, '(smt := true)')
  })

  it('states no state constraint when it is given none', () => {
    assert.notInclude(source, 'stateConstraints')
  })

  it('states the definitions it is given as state constraints, quoted so that a qualified name reads as one', () => {
    const actions = JSON.stringify(join('/tmp', 'actions.json'))
    for (const what of ['invariants', 'temporal'] as const) {
      const constrained = checkerSource('/tmp/spec.json', '/tmp/v.json', 'MCCount2', what, ['Bounded', 'I::fewMsgs'])

      assert.include(
        constrained,
        `quint_module "/tmp/spec.json" (declared := false) (variables := "/tmp/v.json") (actions := ${actions}) ` +
          '(stateConstraints := [«Bounded», «I::fewMsgs»])\n'
      )
    }
  })

  it('has the module write its state variables where the backend reads them', () => {
    assert.include(source, '(variables := "/tmp/a \\"quoted\\" dir/variables.json")')
  })

  it('has the module write the actions of its steps beside its state variables, for --mbt', () => {
    const beside = join(dirname('/tmp/a "quoted" dir/variables.json'), 'actions.json')

    assert.include(source, `(actions := ${JSON.stringify(beside)})`)
  })

  it('builds the compiled checker without running it, and closes the module it opened', () => {
    assert.include(source, 'set_option veil.modelChecker.buildOnly true')
    assert.include(source, '#model_check compiled {} {}')
    assert.isTrue(source.trimEnd().endsWith('end two_phase_commit_3'))
  })

  it('builds the checker of the temporal properties instead, for a temporal check', () => {
    const temporal = checkerSource('/tmp/spec.json', '/tmp/variables.json', 'two_phase_commit_3', 'temporal', [])

    assert.include(temporal, 'set_option veil.modelChecker.buildOnly true')
    assert.include(temporal, '#temporal_check compiled {} {}')
    assert.notInclude(temporal, '#model_check')
  })

  it("is a file of Lean's module system, which the compiled checker requires", () => {
    assert.isTrue(source.startsWith('module\n'))
    assert.include(source, 'public import Quint')
  })
})

describe("the Lean file that checks a spec's inductive invariant", () => {
  const source = inductionSource('/tmp/a "quoted" dir/spec.json', '/tmp/a "quoted" dir/variables.json', 'mutex', {
    onlyInit: false,
    initEquations: false,
  })

  it('loads the spec in the encoding SMT reasons about, stating only the invariants the compiled spec lists', () => {
    assert.include(source, 'quint_module "/tmp/a \\"quoted\\" dir/spec.json" (smt := true) (declared := false)')
  })

  it('has the module write its state variables, which the states of a counterexample hold', () => {
    assert.include(source, '(variables := "/tmp/a \\"quoted\\" dir/variables.json")')
  })

  it('checks the initializer and every action, keeping the assignments of the initializer, and closes the module', () => {
    assert.include(source, '(initEquations := false)')
    assert.include(source, '#quint_check_induction\n')
    assert.isTrue(source.trimEnd().endsWith('end mutex'))
  })

  it('checks only the initializer, with its assignments as equations, to show the state it reaches', () => {
    const init = inductionSource('/tmp/spec.json', '/tmp/variables.json', 'mutex', {
      onlyInit: true,
      initEquations: true,
    })

    assert.include(init, '(initEquations := true)')
    assert.include(init, '#quint_check_induction initializer')
  })
})

describe("the Lean file that has #updr search for a spec's inductive invariant", () => {
  const source = synthesisSource('/tmp/spec.json', 'two_phase_commit', ['consistency', 'q::keys::stages'])

  it('loads the spec in the encoding SMT reasons about, with the invariants it names, quoted where they must be', () => {
    assert.include(
      source,
      'quint_module "/tmp/spec.json" (smt := true) (declared := false) (invariants := [consistency, «q::keys::stages»])\n'
    )
  })

  it('has #updr certify what it finds, and closes the module', () => {
    assert.include(source, '\n#updr certify\n')
    assert.isTrue(source.trimEnd().endsWith('end two_phase_commit'))
  })
})

describe('the Lean file of a bounded symbolic check', () => {
  const queries = [0, 1, 2].map(steps => ({ invariant: 'consistency', steps }))
  const { source, lines } = symbolicSource('/tmp/spec.json', 'two_phase_commit', queries)
  const sourceLines = source.split('\n')

  it('loads the spec in the encoding SMT reasons about, with each invariant that a query names once', () => {
    assert.include(source, '(smt := true) (declared := false) (invariants := [consistency])\n')
  })

  it('asks each query as an unsat trace of its number of steps, which ends where the invariant fails', () => {
    assert.deepEqual(
      lines.map(l => sourceLines.slice(l - 1, sourceLines.indexOf('}', l - 1) + 1).join('\n')),
      [
        'unsat trace [quint_query_0] {\n  assert ¬ consistency\n}',
        'unsat trace [quint_query_1] {\n  any action\n  assert ¬ consistency\n}',
        'unsat trace [quint_query_2] {\n  any 2 actions\n  assert ¬ consistency\n}',
      ]
    )
  })
})

describe('the Lean module that loads a spec for the checks of its proofs', () => {
  const options = [
    { name: 'main', value: 'flag' },
    { name: 'invariants', value: '[typed, down]' },
  ]

  it('loads the spec with the options of the proof file, and does nothing else in its module', () => {
    assert.equal(
      moduleSource('S0123.json', 'flag', options, []),
      'module\n\npublic import Quint\n\nquint_module "S0123.json" (main := flag) (invariants := [typed, down])\n\nend flag\n'
    )
  })

  it('is the same module for the same spec and options, under the Quint library where Lake builds it', () => {
    const name = specModuleName('{"modules":[]}', options, '58c29764b4549839')

    assert.match(name, /^Quint\.Cache\.S[0-9a-f]{16}$/)
    assert.equal(
      specModuleName(
        '{"modules":[]}',
        options.map(o => ({ ...o })),
        '58c29764b4549839'
      ),
      name
    )
  })

  it('is another module once the spec, an option or the Quint library changes', () => {
    const name = specModuleName('{"modules":[]}', options, '58c29764b4549839')

    assert.notEqual(specModuleName('{"modules":[ ]}', options, '58c29764b4549839'), name)
    const fewer = [options[0], { name: 'invariants', value: '[typed]' }]
    assert.notEqual(specModuleName('{"modules":[]}', fewer, '58c29764b4549839'), name)
    const more = [...options, { name: 'smt', value: 'true' }]
    assert.notEqual(specModuleName('{"modules":[]}', more, '58c29764b4549839'), name)
    assert.notEqual(specModuleName('{"modules":[]}', options, '0d1e2f3a4b5c6d7e'), name)
  })

  it('has the other files of a proof built under a name of their own for each folder and spec module', () => {
    const name = proofModulesName('Quint.Cache.S0123', 'proofs')

    assert.match(name, /^Quint\.Cache\.P[0-9a-f]{16}$/)
    assert.equal(proofModulesName('Quint.Cache.S0123', './proofs/'), name)
    assert.notEqual(proofModulesName('Quint.Cache.S0123', 'proofs/raft'), name)
    assert.notEqual(proofModulesName('Quint.Cache.S4567', 'proofs'), name)
  })
})

describe('the checker that a check runs', () => {
  const workspace = { dir: '/mocked/workspace', env: {}, library: '58c29764b4549839' }
  const source = checkerSource('spec.json', 'variables.json', 'two_phase_commit_3', 'invariants', [])
  let root: string

  before(() => {
    root = mkdtempSync(join(tmpdir(), 'quint-veil-checkers-'))
  })

  after(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('is the same checker for the same spec and check, kept in the workspace', () => {
    const dir = checkerDir(workspace, '{"modules":[]}', source)

    assert.equal(dirname(dir), join(workspace.dir, '.lake', 'quint_checkers'))
    assert.match(basename(dir), /^[0-9a-f]{16}$/)
    assert.equal(checkerDir({ ...workspace }, '{"modules":[]}', `${source}`), dir)
  })

  it('searches on every core for invariants, and on one thread for temporal properties', () => {
    assert.deepEqual(checkerArgs('invariants', 8), ['8', '20', '1'])
    assert.deepEqual(checkerArgs('invariants', 1), [])
    assert.deepEqual(checkerArgs('temporal', 8), [])
  })

  it('is another checker once the spec, the check or the Quint library changes', () => {
    const dir = checkerDir(workspace, '{"modules":[]}', source)

    assert.notEqual(checkerDir(workspace, '{"modules":[ ]}', source), dir)
    const temporal = checkerSource('spec.json', 'variables.json', 'two_phase_commit_3', 'temporal', [])
    assert.notEqual(checkerDir(workspace, '{"modules":[]}', temporal), dir)
    assert.notEqual(checkerDir({ ...workspace, library: '0d1e2f3a4b5c6d7e' }, '{"modules":[]}', source), dir)
  })

  it('is installed whole, with the state variables and the actions of its spec, under its folder', async () => {
    const built = join(root, 'built')
    mkdirSync(built)
    writeFileSync(join(built, 'binary'), 'the checker')
    writeFileSync(join(built, 'variables.json'), '[]')
    writeFileSync(join(built, 'actions.json'), '{"nondets":[],"init":[],"labels":[]}')
    const dir = join(root, 'installed', 'c0ffee')

    const installed = await installChecker(join(built, 'binary'), join(built, 'variables.json'), dir)

    assert.isTrue(installed.isRight())
    assert.equal(readFileSync(join(dir, 'checker'), 'utf8'), 'the checker')
    assert.equal(readFileSync(join(dir, 'variables.json'), 'utf8'), '[]')
    assert.equal(readFileSync(join(dir, 'actions.json'), 'utf8'), '{"nondets":[],"init":[],"labels":[]}')
    assert.isFalse(existsSync(join(built, 'binary')), 'the binary is moved, not copied')
    assert.deepEqual(readdirSync(join(root, 'installed')), ['c0ffee'])
  })

  it('stays the checker that another check installed first', async () => {
    const dir = join(root, 'raced', 'c0ffee')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'checker'), 'the first checker')
    writeFileSync(join(root, 'second'), 'the second checker')
    writeFileSync(join(root, 'variables.json'), '[]')
    writeFileSync(join(root, 'actions.json'), '{"nondets":[],"init":[],"labels":[]}')

    const installed = await installChecker(join(root, 'second'), join(root, 'variables.json'), dir)

    assert.isTrue(installed.isRight())
    assert.equal(readFileSync(join(dir, 'checker'), 'utf8'), 'the first checker')
    assert.deepEqual(readdirSync(join(root, 'raced')), ['c0ffee'])
  })

  it('is deleted once the workspace keeps enough checkers that were used after it', () => {
    const kept = join(root, 'kept')
    for (const [i, name] of ['a', 'b', 'c', 'd', 'e'].entries()) {
      mkdirSync(join(kept, name), { recursive: true })
      writeFileSync(join(kept, name, 'checker'), name)
      utimesSync(join(kept, name), 1_000_000 + i, 1_000_000 + i)
    }
    // `a` was built first and used last.
    utimesSync(join(kept, 'a'), 2_000_000, 2_000_000)

    pruneCheckers(kept, 3)

    assert.sameMembers(readdirSync(kept), ['a', 'd', 'e'])
    assert.equal(readFileSync(join(kept, 'a', 'checker'), 'utf8'), 'a')
  })

  it('stays for a minute after it was used, however many checkers were used after it', () => {
    const recent = join(root, 'recent')
    for (const name of ['a', 'b', 'c']) {
      mkdirSync(join(recent, name), { recursive: true })
    }

    pruneCheckers(recent, 1)

    assert.sameMembers(readdirSync(recent), ['a', 'b', 'c'])
  })

  it('has its actions read only for --mbt, so that a check without it cannot fail on them', async function () {
    // The checker is a shell script.
    if (process.platform === 'win32') {
      this.skip()
    }
    const ws = { ...workspace, dir: join(root, 'workspace') }
    const dir = checkerDir(ws, '{"modules":[]}', source)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'checker'), `#!/bin/sh\nexec /bin/cat '${join(fixtures, 'two_phase_commit_ok.out')}'\n`, {
      mode: 0o755,
    })
    writeFileSync(join(dir, 'variables.json'), '[]')
    writeFileSync(join(dir, 'actions.json'), '{"nondets":[],"init":[],"labels":{"constructor":{}}}')

    const plain = await check(ws, '{"modules":[]}', 'two_phase_commit_3', 'invariants', [], 1, 0)
    const mbt = await check(ws, '{"modules":[]}', 'two_phase_commit_3', 'invariants', [], 1, 0, true)

    assert.equal(plain.kind, 'ok')
    assert.equal(mbt.kind, 'error')
    assert.include(mbt.kind === 'error' ? mbt.message : '', 'unreadable actions')
  })
})

describe('how many checkers a check keeps when it compiles one', () => {
  it('is 4 when QUINT_VEIL_CHECKERS is unset or empty', () => {
    assert.equal(checkersKept(undefined).value, 4)
    assert.equal(checkersKept('').value, 4)
  })

  it('is the positive integer that QUINT_VEIL_CHECKERS gives', () => {
    assert.equal(checkersKept('1').value, 1)
    assert.equal(checkersKept('12').value, 12)
  })

  it('is refused, with the value, when QUINT_VEIL_CHECKERS is anything but a positive integer', () => {
    for (const value of ['0', '-2', '2.5', '1e3', ' 3', 'four', '99999999999999999999']) {
      const kept = checkersKept(value)
      assert.isTrue(kept.isLeft(), value)
      assert.equal(kept.value, `QUINT_VEIL_CHECKERS must be a positive integer, found: ${value}`)
    }
  })

  it('is the number given to the check, which deletes the checkers beyond it once it compiles its own', async function () {
    // The shell stub of `lake` below requires Linux or macOS.
    if (process.platform !== 'linux' && process.platform !== 'darwin') {
      this.skip()
    }
    const root = mkdtempSync(join(tmpdir(), 'quint-veil-kept-'))
    const bin = join(root, 'bin')
    const checkers = join(root, 'workspace', '.lake', 'quint_checkers')
    mkdirSync(bin)
    writeFileSync(join(root, 'checker'), `#!/bin/sh\necho '{"result":"no_violation_found","explored_states":1}'\n`, {
      mode: 0o755,
    })
    // Builds that checker without Lean: it writes the state variables and the actions where the Lean file says, and
    // reports the binary as Veil does.
    const lake = String.raw`#!/bin/sh
echo '[]' > "$(sed -n 's/.*(variables := "\([^"]*\)").*/\1/p' "$2")"
echo '{}' > "$(sed -n 's/.*(actions := "\([^"]*\)").*/\1/p' "$2")"
cp "$QUINT_TEST_CHECKER" built
mkdir -p build
echo "VEIL_BUILD_ONLY {\"binary\":\"$PWD/built\",\"build_folder\":\"$PWD/build\"}"
`
    writeFileSync(join(bin, 'lake'), lake, { mode: 0o755 })
    for (let i = 0; i < 5; i++) {
      mkdirSync(join(checkers, `old${i}`), { recursive: true })
      utimesSync(join(checkers, `old${i}`), 1_000_000 + i, 1_000_000 + i)
    }
    const env = { PATH: [bin, '/usr/bin', '/bin'].join(delimiter), QUINT_TEST_CHECKER: join(root, 'checker') }
    const workspace = { dir: join(root, 'workspace'), env, library: '58c29764b4549839' }
    try {
      const outcome = await check(workspace, '{"modules":[]}', 'm', 'invariants', [], 2, 0)

      assert.deepEqual(outcome, { kind: 'ok', exploredStates: 1 })
      const remaining = readdirSync(checkers)
      assert.lengthOf(remaining, 2, 'the new checker and the one used last before it')
      assert.deepEqual(
        remaining.filter(name => name.startsWith('old')),
        ['old4']
      )
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('reading what Lean reports when it builds a checker', () => {
  it('finds the binary and its build folder', () => {
    const built = builtBinary(readFileSync(join(fixtures, 'build_ok.txt'), 'utf8'), 'exit code 0')

    if (built.isLeft()) {
      assert.fail(built.value)
    }
    assert.match(built.value.binary, /^\/mocked\/workspace\/\.lake\/model_checkers\/QuintVerify_rec_model_check_\d+$/)
    assert.match(built.value.buildFolder, /^\/mocked\/workspace\/\.lake\/model_checker_builds\//)
  })

  it('refuses a checker Veil built past an action that did not elaborate', () => {
    const built = builtBinary(readFileSync(join(fixtures, 'build_partial.txt'), 'utf8'), 'exit code 0')

    assert.isTrue(built.isLeft(), 'a checker of a partly translated spec would explore another system')
    assert.include(built.value, 'Error in action DiningPhilosophers_pickBothForks: Type mismatch')
  })

  it('says how Lean ended when it stopped without a word, as when it runs out of memory', () => {
    const built = builtBinary('', 'signal SIGKILL')

    assert.isTrue(built.isLeft())
    assert.include(built.value, 'Lean ended with signal SIGKILL, and no output')
  })

  it("reports Lean's errors when it built no checker", () => {
    const built = builtBinary(readFileSync(join(fixtures, 'build_error.txt'), 'utf8'), 'exit code 1')

    assert.isTrue(built.isLeft())
    assert.include(built.value, "an init with 2 branches; Veil's after_init is one program is not supported")
  })
})

describe('the output collected from a checker', () => {
  // A progress report, which the checker prints as a line of its own.
  const progress = JSON.stringify({ status: 'Running...', details: { modelCheck: { metrics: { distinctStates: 7 } } } })
  let root: string

  before(() => {
    root = mkdtempSync(join(tmpdir(), 'quint-veil-output-'))
  })

  after(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('keeps a result longer than twice the output kept whole', async function () {
    this.timeout(60_000)
    const set = { elements: Array.from({ length: 20_000 }, (_, i) => i + 1), $veil: 'set' }
    const state = (i: number) => ({
      fields: {
        fields: [
          { value: set, name: 's' },
          { value: i, name: 'x' },
        ],
      },
    })
    // Each state is longer than 300,000 characters.
    const states = Array.from({ length: Math.ceil((2 * OUTPUT_KEPT) / 300_000) }, (_, i) => state(i))
    const result = leanPretty({
      violation: { violates: ['inv'], kind: 'safety_failure' },
      trace: { states },
      result: 'found_violation',
    })
    assert.isAbove(result.length, 2 * OUTPUT_KEPT, 'the result is trimmed as it arrives')

    const output = await printed(`${progress}\n${progress}\n${result}\n`)

    const outcome = readOutcome(output, [])
    assert.equal(outcome.kind, 'violation', outcome.kind === 'error' ? outcome.message.slice(0, 200) : '')
    assert.equal(outcome.kind === 'violation' ? outcome.states.length : 0, states.length)
    assert.isTrue(output.endsWith(`${result}\n`), 'the result is kept whole')
  })

  it('keeps at most twice the output kept of progress, cut where a report starts', async function () {
    this.timeout(60_000)
    const reports = Array<string>(Math.ceil((3 * OUTPUT_KEPT) / progress.length)).fill(`${progress}\n`)
    const result = leanPretty({ result: 'no_violation_found', explored_states: 288 })

    const output = await printed(`${reports.join('')}${result}\n`)

    assert.isAtMost(output.length, 2 * OUTPUT_KEPT)
    assert.isTrue(output.startsWith(`${progress}\n`), 'the output starts with a whole report')
    assert.deepEqual(readOutcome(output, []), { kind: 'ok', exploredStates: 288 })
  })

  describe('with small limits', () => {
    // Kept: 100 characters, and a document up to 1,000 characters long.
    const collector = () => new OutputCollector(100, 1_000)
    const reports = `${progress}\n`.repeat(5)
    // A result over many lines, each indented but the first, of about 14 characters a line.
    const result = (lines: number) =>
      leanPretty({ result: 'found_violation', trace: Array.from({ length: lines }, (_, i) => `s${i}`) }) + '\n'

    /** Feed `text` to `c` as `stream` prints it, in chunks of `size`, and return the longest `c` kept on the way. */
    function feed(c: OutputCollector, stream: 'stdout' | 'stderr', text: string, size = 7): number {
      let longest = 0
      for (let i = 0; i < text.length; i += size) {
        c.collect(stream, text.slice(i, i + size))
        longest = Math.max(longest, c.text.length)
      }
      return longest
    }

    it('keeps a result whole when more output follows it', () => {
      const c = collector()
      const long = result(30)
      assert.isAbove(long.length, 200, 'the result is trimmed as it arrives')
      feed(c, 'stdout', reports + long)
      feed(c, 'stdout', '\n')
      feed(c, 'stderr', 'warning: done\n')

      assert.equal(c.text, `${long}\nwarning: done\n`)
    })

    it('keeps a result longer than what is kept but shorter than twice that, after progress', () => {
      const c = collector()
      const medium = result(10)
      assert.isAbove(medium.length, 100)
      assert.isBelow(medium.length, 200)
      feed(c, 'stdout', reports + medium)

      assert.equal(c.text, medium)
    })

    it('keeps the start of a document when another stream prints inside one of its lines', () => {
      const c = collector()
      const long = result(30)
      const inside = long.indexOf('"s3"')
      feed(c, 'stdout', reports)
      feed(c, 'stdout', long.slice(0, inside), long.length)
      feed(c, 'stderr', 'warning\n')
      feed(c, 'stdout', long.slice(inside), long.length)

      assert.isTrue(c.text.startsWith('{\n "result"'), c.text.slice(0, 40))
    })

    it('cuts a document longer than the document limit', () => {
      const c = collector()
      const huge = result(500)
      assert.isAbove(huge.length, 1_000)
      const longest = feed(c, 'stdout', reports + huge)

      assert.isAtMost(longest, 1_000 + 7)
      assert.isAtMost(c.text.length, 200)
      assert.isTrue(huge.endsWith(c.text), 'what is kept is the end of the document')
      assert.isTrue(c.text.startsWith(' '), 'the document is cut where a line starts')
    })

    it('keeps output without a line break within the document limit', () => {
      const c = collector()
      const longest = feed(c, 'stderr', 'x'.repeat(5_000))

      assert.isAtMost(longest, 1_000 + 7)
      assert.isAtMost(c.text.length, 200)
    })

    it('keeps at most twice the output kept of progress, cut where a report starts', () => {
      const c = collector()
      const longest = feed(c, 'stdout', reports.repeat(20))

      assert.isAtMost(longest, 200 + 7)
      assert.isTrue(c.text.startsWith(`${progress}\n`), 'the output starts with a whole report')
    })
  })

  /** What `run` collects from a process that prints `text`. */
  async function printed(text: string): Promise<string> {
    const file = join(root, 'printed.txt')
    writeFileSync(file, text)
    const copy = `process.stdout.write(require('fs').readFileSync(${JSON.stringify(file)}))`
    return (await run(process.execPath, ['-e', copy], root, process.env, 0)).output
  }

  /** `value` as Lean's `Json.pretty` lays out the checker's result: over many lines, each indented but the first. */
  function leanPretty(value: unknown): string {
    // `JSON.stringify` puts the last closing brace on a line of its own, where Lean ends the last line with it.
    return JSON.stringify(value, null, 1).replace(/\n}$/, '}')
  }
})

describe('the workspace a set of Lean sources is built in', () => {
  let home: string
  let sources: string
  const quintHome = process.env.QUINT_HOME

  before(() => {
    home = mkdtempSync(join(tmpdir(), 'quint-veil-home-'))
    process.env.QUINT_HOME = home
    sources = mkdtempSync(join(tmpdir(), 'quint-veil-sources-'))
    cpSync(leanSourcesDir(), sources, { recursive: true, filter: src => !src.includes('.lake') })
  })

  after(() => {
    rmSync(home, { recursive: true, force: true })
    rmSync(sources, { recursive: true, force: true })
    if (quintHome === undefined) {
      delete process.env.QUINT_HOME
    } else {
      process.env.QUINT_HOME = quintHome
    }
  })

  it("lives in Quint's configuration directory", () => {
    assert.isTrue(workspaceDir(sources).startsWith(join(home, 'veil', 'workspace-')))
  })

  it('stays the same when only the Quint library changes, so Veil is not built again', () => {
    const before = workspaceDir(sources)
    writeFileSync(join(sources, 'Quint', 'Embed.lean'), '-- another library\n', { flag: 'a' })

    assert.equal(workspaceDir(sources), before)
  })

  it('changes when the version of Veil changes', () => {
    const before = workspaceDir(sources)
    writeFileSync(join(sources, 'lake-manifest.json'), '\n', { flag: 'a' })

    assert.notEqual(workspaceDir(sources), before)
  })
})

describe('whether Veil is ready', () => {
  let home: string
  const saved = { home: process.env.QUINT_HOME, lean: process.env.QUINT_LEAN_DIR }

  before(() => {
    home = mkdtempSync(join(tmpdir(), 'quint-veil-home-'))
    process.env.QUINT_HOME = home
  })

  after(() => {
    rmSync(home, { recursive: true, force: true })
    for (const [name, value] of [
      ['QUINT_HOME', saved.home],
      ['QUINT_LEAN_DIR', saved.lean],
    ] as const) {
      if (value === undefined) {
        delete process.env[name]
      } else {
        process.env[name] = value
      }
    }
  })

  it('is not, in a home where nothing is installed, and says where it would be', () => {
    delete process.env.QUINT_LEAN_DIR
    const status = veilStatus()

    if (status.isLeft()) {
      assert.fail(status.value)
    }
    assert.isFalse(status.value.ready)
    assert.isTrue(status.value.workspace.startsWith(join(home, 'veil', 'workspace-')))
  })

  it('reads the Lean sources where QUINT_LEAN_DIR points', () => {
    process.env.QUINT_LEAN_DIR = join(home, 'lean')

    assert.equal(leanSourcesDir(), join(home, 'lean'))
  })

  it('names the Lean sources it cannot find', () => {
    process.env.QUINT_LEAN_DIR = join(home, 'no-lean-here')

    const status = veilStatus()

    assert.isTrue(status.isLeft())
    assert.include(status.isLeft() ? status.value : '', `missing from ${join(home, 'no-lean-here')}: lakefile.lean`)
  })

  it('runs Lake under an elan already on PATH, leaving its environment as it is', () => {
    const bin = dirWith('elan', 0o755)

    const env = elanEnv(findElan([join(home, 'empty'), bin].join(delimiter)))

    assert.equal(env.ELAN_HOME, process.env.ELAN_HOME)
    assert.equal(env.PATH, process.env.PATH)
  })

  it("installs its own elan in Quint's configuration directory when none is on PATH", () => {
    const elan = findElan(dirWith('lake', 0o755))

    const env = elanEnv(elan)

    assert.deepEqual(elan, { kind: 'quint', home: join(home, 'veil', 'elan') })
    assert.equal(env.ELAN_HOME, join(home, 'veil', 'elan'))
    assert.equal(env.PATH?.split(delimiter)[0], join(home, 'veil', 'elan', 'bin'))
  })

  it('does not take a file named elan that cannot run for an elan', function () {
    // Windows does not enforce POSIX executable permission bits.
    if (process.platform === 'win32') {
      this.skip()
    }
    assert.equal(findElan(dirWith('elan', 0o644)).kind, 'quint')
  })

  it('is never set up on Windows, which Veil does not support, and nothing is downloaded there', async () => {
    delete process.env.QUINT_LEAN_DIR
    const platform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32' })
    try {
      const workspace = await ensureVeil(0)

      assert.isTrue(workspace.isLeft())
      assert.include(workspace.isLeft() ? workspace.value : '', 'does not run on Windows')
      assert.isFalse(existsSync(join(home, 'veil')))
    } finally {
      Object.defineProperty(process, 'platform', { value: platform })
    }
  })

  it('serializes concurrent setup and rechecks whether the first process finished it', async function () {
    // Veil setup and the shell stubs below require Linux or macOS.
    if (process.platform !== 'linux' && process.platform !== 'darwin') {
      this.skip()
    }
    const sources = join(home, 'concurrent-sources')
    const bin = join(home, 'concurrent-bin')
    const builds = join(home, 'builds')
    cpSync(leanSourcesDir(), sources, { recursive: true, filter: src => !src.includes('.lake') })
    writeFileSync(join(sources, 'lake-manifest.json'), '\n', { flag: 'a' })
    mkdirSync(bin)
    for (const tool of ['elan', 'git', 'curl', 'npm', 'unzip']) {
      writeFileSync(join(bin, tool), '#!/bin/sh\n', { mode: 0o755 })
    }
    writeFileSync(join(bin, 'lake'), '#!/bin/sh\nprintf "build\\n" >> "$QUINT_TEST_BUILDS"\n', {
      mode: 0o755,
    })
    const searchPath = process.env.PATH
    const leanDir = process.env.QUINT_LEAN_DIR
    process.env.PATH = bin
    process.env.QUINT_LEAN_DIR = sources
    process.env.QUINT_TEST_BUILDS = builds
    try {
      const [first, second] = await Promise.all([ensureVeil(0), ensureVeil(0)])

      assert.isTrue(first.isRight(), `${first.value}`)
      assert.isTrue(second.isRight(), `${second.value}`)
      assert.equal(readFileSync(builds, 'utf8'), 'build\n')
      if (first.isRight()) {
        rmSync(first.value.dir, { recursive: true, force: true })
      }
    } finally {
      process.env.PATH = searchPath
      if (leanDir === undefined) {
        delete process.env.QUINT_LEAN_DIR
      } else {
        process.env.QUINT_LEAN_DIR = leanDir
      }
      delete process.env.QUINT_TEST_BUILDS
    }
  })

  it('names the programs that Lake fetches Veil with, which are missing, before anything is downloaded', async () => {
    delete process.env.QUINT_LEAN_DIR
    const platform = process.platform
    const searchPath = process.env.PATH
    Object.defineProperty(process, 'platform', { value: 'linux' })
    process.env.PATH = [dirWith('git', 0o755), dirWith('npm', 0o755)].join(delimiter)
    try {
      const workspace = await ensureVeil(0)

      assert.isTrue(workspace.isLeft())
      assert.match(workspace.isLeft() ? workspace.value : '', /on PATH, .*: curl, unzip$/)
      assert.isFalse(existsSync(join(home, 'veil', '.setup.lock')))
    } finally {
      Object.defineProperty(process, 'platform', { value: platform })
      process.env.PATH = searchPath
    }
  })

  /** A fresh directory holding one file, `name`, with permissions `mode`. */
  function dirWith(name: string, mode: number): string {
    const dir = mkdtempSync(join(home, 'bin-'))
    writeFileSync(join(dir, name), '#!/bin/sh\n', { mode })
    return dir
  }
})
