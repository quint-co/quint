/**
 * Checks of the emitted TLA+ with model checkers, against outcomes that are known to be right.
 *
 * The expected outcomes were produced by TLC on the TLA+ that Apalache prints for the same Quint
 * module, which is how `quint verify --backend tlc` works. Without Java and the Apalache
 * distribution the tests are skipped. They are controlled by two environment variables:
 *
 *  - `QUINT_TLA_DIFFERENTIAL=1` also checks the specs of `examples/`, and compares each outcome
 *    with a fresh one from the Apalache route, which starts an Apalache server.
 *  - `QUINT_TLA_MANYAN=<path>` also runs the Manyan binary at the path on the emitted modules.
 */

import { describe, it } from 'mocha'
import { assert } from 'chai'
import { spawnSync } from 'child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import { DEFAULT_APALACHE_VERSION_TAG } from '../../src/apalache'
import { CompiledStage } from '../../src/cliCommands'
import { apalacheDistDir } from '../../src/config'
import { newRng } from '../../src/rng'
import { Evaluator } from '../../src/runtime/impl/evaluator'
import { newTraceRecorder } from '../../src/runtime/trace'
import { communityModuleFiles } from '../../src/tla/communityModules'
import { TlaModuleFile } from '../../src/tla/emitTlaplus'
import { generateCfg } from '../../src/tlc'
import { firstPassInvariants } from '../../src/verify'
import { compileText, emitCompiled } from './util'

/** What a model checker concluded, with the number of distinct states when it explored them all */
interface Outcome {
  verdict: 'holds' | 'violated' | 'error'
  states?: number
}

interface Case {
  /** Path from the folder of the suite */
  file: string
  /** Command-line arguments of `quint verify`, by name */
  args: Record<string, string>
  /** Explore only the behaviors of this many states, for a spec with infinitely many states */
  depth?: number
  /** Set when the Apalache route does not print a built-in that the spec applies */
  onlyNative?: true
  expected: Outcome
}

interface Checker {
  name: string
  available: boolean
  /** The command that checks a module in the folder `dir`, without the module name */
  command: (dir: string, depth?: number) => string[]
}

const jar = join(apalacheDistDir(DEFAULT_APALACHE_VERSION_TAG), 'apalache', 'lib', 'apalache.jar')
const tlc: Checker = {
  name: 'TLC',
  available: existsSync(jar) && spawnSync('java', ['-version']).status === 0,
  command: (dir, depth) => [
    'java',
    `-Djava.io.tmpdir=${dir}`,
    '-cp',
    jar,
    'tlc2.TLC',
    '-deadlock',
    '-metadir',
    dir,
    ...(depth === undefined ? [] : ['-dfid', `${depth}`]),
  ],
}
const manyan: Checker = {
  name: 'Manyan',
  available: existsSync(process.env.QUINT_TLA_MANYAN ?? ''),
  command: () => [process.env.QUINT_TLA_MANYAN!, '-deadlock'],
}

const holds = (states: number): Outcome => ({ verdict: 'holds', states })
const violated: Outcome = { verdict: 'violated', states: undefined }

const fixtures = resolve(__dirname, '../../testFixture/tla')
const focused: Case[] = [
  { file: 'builtins.qnt', args: { invariant: 'allHold' }, onlyNative: true, expected: holds(3) },
  { file: 'builtins.qnt', args: { invariant: 'checkerOnly' }, onlyNative: true, expected: holds(3) },
  // The checker must not hold an invariant true without evaluating the comparisons
  { file: 'builtins.qnt', args: { invariant: 'round < 0 or not(allHold)' }, onlyNative: true, expected: violated },
  { file: 'builtins.qnt', args: { invariant: 'round < 0 or not(checkerOnly)' }, onlyNative: true, expected: violated },
  { file: 'boundedQueue.qnt', args: { main: 'boundedQueueOfTwo', invariant: 'safe' }, expected: holds(77) },
  { file: 'boundedQueue.qnt', args: { main: 'boundedQueueOfTwo', invariant: 'neverFull' }, expected: violated },
  { file: 'boundedQueue.qnt', args: { main: 'boundedQueueOfTwo', invariant: 'neverPopsTwice' }, expected: violated },
  { file: 'liveness.qnt', args: { temporal: 'reachesThree' }, expected: holds(4) },
  { file: 'liveness.qnt', args: { temporal: 'keepsChanging' }, expected: holds(4) },
  { file: 'liveness.qnt', args: { temporal: 'oneLeadsToTwo' }, expected: holds(4) },
  { file: 'liveness.qnt', args: { temporal: 'stepsOrStutters' }, expected: holds(4) },
  { file: 'liveness.qnt', args: { temporal: 'reachesThreeUnfairly' }, expected: violated },
  { file: 'liveness.qnt', args: { temporal: 'staysSmall' }, expected: violated },
  { file: 'liveness.qnt', args: { temporal: 'neverRestarts' }, expected: violated },
]

// Whole state spaces of specs in `examples/`
const examples: Case[] = [
  { file: 'classic/distributed/DiningPhilosophers/DiningPhilosophers5.qnt', args: {}, expected: holds(352) },
  { file: 'classic/distributed/ewd426/ewd426.qnt', args: {}, expected: holds(117649) },
  { file: 'classic/distributed/ewd426/ewd426_3.qnt', args: {}, expected: holds(729) },
  { file: 'classic/distributed/ewd426/ewd426_4.qnt', args: {}, expected: holds(1024) },
  {
    file: 'classic/distributed/ewd840/ewd840.qnt',
    args: { main: 'ewd840_3', invariant: 'TerminationDetection' },
    expected: holds(302),
  },
  { file: 'classic/distributed/ReliableBroadcast/reliablebc.qnt', args: {}, expected: holds(111) },
  { file: 'classic/distributed/TeachingConcurrency/mutex.qnt', args: { invariant: 'correctness' }, expected: holds(8) },
  { file: 'classic/distributed/TwoLayeredCache/two_layered_cache.qnt', args: {}, expected: holds(98287) },
  {
    file: 'classic/distributed/TwoPhaseCommit/two_phase_commit.qnt',
    args: { main: 'two_phase_commit_3' },
    expected: holds(288),
  },
  { file: 'classic/sequential/BinSearch/BinSearch.qnt', args: { main: 'BinSearch10' }, expected: holds(5) },
  { file: 'games/rock_paper_scissors/play_rock_paper_scissors.qnt', args: {}, expected: holds(19) },
  { file: 'games/secret-santa/secret_santa.qnt', args: { main: 'quint_team_secret_santa' }, expected: holds(2560) },
  { file: 'games/tictactoe/tictactoe.qnt', args: {}, expected: holds(871) },
  { file: 'language-features/booleans.qnt', args: {}, expected: holds(2) },
  { file: 'language-features/imports.qnt', args: {}, expected: holds(1) },
  { file: 'language-features/records.qnt', args: {}, expected: holds(2) },
  { file: 'language-features/tuples.qnt', args: {}, expected: holds(2) },
  { file: 'language-features/strongFairness.qnt', args: { temporal: 'eventuallyHundredDegrees' }, expected: holds(4) },
  { file: 'language-features/weakFairness.qnt', args: { temporal: 'notDoneLeadsToDone' }, expected: holds(2) },
  { file: 'puzzles/prisoners/prisoners.qnt', args: { main: 'prisoners3' }, expected: holds(70) },
  { file: 'puzzles/river/river.qnt', args: {}, expected: holds(20) },
  { file: 'tutorials/hello.qnt', args: {}, expected: holds(3) },
  { file: 'tutorials/repl/kettle.qnt', args: {}, expected: holds(163) },
  // Properties given on the command line
  { file: 'games/tictactoe/tictactoe.qnt', args: { temporal: 'XMustEventuallyWin' }, expected: violated },
  { file: 'games/tictactoe/tictactoe.qnt', args: { invariant: 'not(stalemate)' }, expected: violated },
  {
    file: 'games/secret-santa/secret_santa.qnt',
    args: { main: 'quint_team_secret_santa', invariant: 'inv' },
    expected: violated,
  },
  {
    file: 'games/secret-santa/secret_santa.qnt',
    args: { main: 'quint_team_secret_santa', invariant: 'safe_from_memorizers' },
    expected: holds(2560),
  },
  {
    file: 'classic/distributed/ewd840/ewd840.qnt',
    args: { main: 'ewd840_3', temporal: 'liveness' },
    expected: holds(302),
  },
  {
    file: 'classic/distributed/ewd840/ewd840.qnt',
    args: { main: 'ewd840_3', temporal: 'falseLiveness' },
    expected: violated,
  },
  {
    file: 'classic/distributed/ewd840/ewd840.qnt',
    args: { main: 'ewd840_3', temporal: 'NeverChangeColor' },
    expected: violated,
  },
  {
    file: 'classic/distributed/DiningPhilosophers/DiningPhilosophers5.qnt',
    args: { temporal: 'DeadlockFreedom' },
    expected: holds(352),
  },
  {
    file: 'classic/distributed/DiningPhilosophers/DiningPhilosophers5.qnt',
    args: { temporal: 'LivelockFreedom' },
    expected: holds(352),
  },
  { file: 'puzzles/prisoners/prisoners.qnt', args: { main: 'prisoners3', temporal: 'liveness' }, expected: violated },
  { file: 'puzzles/prisoners/prisoners.qnt', args: { main: 'prisoners3', temporal: 'safety' }, expected: holds(70) },
  {
    file: 'classic/distributed/TwoPhaseCommit/two_phase_commit.qnt',
    args: { main: 'two_phase_commit_3', temporal: 'commitStays' },
    expected: holds(288),
  },
  {
    file: 'classic/distributed/TwoPhaseCommit/two_phase_commit.qnt',
    args: { main: 'two_phase_commit_3', invariant: 'coordinatorStage != Committed' },
    expected: violated,
  },
  // Specs with infinitely many states
  { file: 'language-features/option.qnt', args: {}, depth: 4, expected: holds(727) },
  { file: 'language-features/lists.qnt', args: {}, depth: 4, expected: holds(4) },
  { file: 'language-features/maps.qnt', args: {}, depth: 4, expected: holds(4) },
  { file: 'language-features/sets.qnt', args: {}, depth: 4, expected: holds(4) },
  { file: 'language-features/nondetEx.qnt', args: {}, depth: 4, expected: holds(66) },
  { file: 'language-features/instances.qnt', args: {}, depth: 4, expected: holds(4) },
  { file: 'cosmwasm/zero-to-hero/vote.qnt', args: { main: 'state' }, depth: 3, expected: holds(159041) },
  { file: 'cryptography/utxo/utxo.qnt', args: {}, depth: 3, expected: holds(360601) },
  {
    file: 'classic/distributed/ReadersWriters/ReadersWriters.qnt',
    args: { main: 'ReadersWriters_5', init: 'Init', step: 'Next' },
    depth: 4,
    expected: holds(931),
  },
  {
    file: 'classic/distributed/Bakery/bakery.qnt',
    args: { main: 'verification', invariant: 'correctness' },
    depth: 5,
    expected: holds(515),
  },
  { file: 'cosmos/ics20/ics20.qnt', args: { main: 'ics20Test' }, depth: 3, expected: holds(981) },
]

/** The compiled stage of a case and the TLC configuration that `quint verify` writes for it */
async function compileCase(folder: string, { file, args }: Case): Promise<{ compiled: CompiledStage; cfg: string }> {
  const path = join(folder, file)
  const compiled = await compileText(readFileSync(path, 'utf8'), args, path)
  const cfg = generateCfg({
    tlaCode: '',
    moduleName: compiled.main!,
    invariants: firstPassInvariants(compiled),
    hasTemporal: args.temporal !== undefined,
  })
  return { compiled, cfg }
}

/** Run a checker on the modules, of which the first is the root, in a folder of their own */
function check(checker: Checker, modules: TlaModuleFile[], cfg: string, depth?: number): Outcome {
  const dir = mkdtempSync(join(tmpdir(), 'quint-tla-'))
  try {
    modules.forEach(module => writeFileSync(join(dir, `${module.name}.tla`), module.text))
    writeFileSync(join(dir, `${modules[0].name}.cfg`), cfg)
    const [program, ...options] = checker.command(dir, depth)
    const run = spawnSync(program, [...options, modules[0].name], { cwd: dir, encoding: 'utf8' })
    // TLC exits with 10 to 14 when it finds a violation. The states that it found before depend
    // on the order in which it explores them, so they are not part of the outcome.
    if (run.status !== 0) {
      return run.status !== null && run.status >= 10 && run.status <= 14 ? violated : { verdict: 'error' }
    }
    const counts = Array.from(run.stdout.matchAll(/(\d+) distinct states found/g))
    return holds(Number(counts[counts.length - 1][1]))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** The outcome of TLC on the TLA+ that `quint compile --target tlaplus` prints through Apalache */
function checkThroughApalache(folder: string, { file, args, depth }: Case, main: string, cfg: string): Outcome {
  const flags = Object.entries(args).flatMap(([name, value]) => [`--${name}`, value])
  const compile = spawnSync(
    'node',
    ['-r', 'ts-node/register', 'src/cli.ts', 'compile', '--target', 'tlaplus', ...flags, join(folder, file)],
    { cwd: resolve(__dirname, '../..'), encoding: 'utf8', env: { ...process.env, TS_NODE_TRANSPILE_ONLY: '1' } }
  )
  assert.equal(compile.status, 0, compile.stderr)
  return check(tlc, [{ name: main, text: compile.stdout }], cfg, depth)
}

const differential = process.env.QUINT_TLA_DIFFERENTIAL !== undefined

function describeCases(checker: Checker, folder: string, cases: Case[]) {
  cases.forEach(testCase => {
    const args = Object.entries(testCase.args).map(([name, value]) => `--${name} ${value}`)
    const depth = testCase.depth === undefined ? '' : `, to depth ${testCase.depth}`
    it(`${[testCase.file, ...args].join(' ')}${depth}: ${testCase.expected.verdict}`, async function () {
      this.timeout(300_000)
      if (!checker.available || (testCase.depth !== undefined && checker !== tlc)) {
        this.skip()
      }
      const { compiled, cfg } = await compileCase(folder, testCase)

      const { root, extended } = emitCompiled(compiled).unwrap()
      const libraries = extended.length > 0 ? (await communityModuleFiles(extended)).unwrap() : []

      const outcome = check(checker, [root, ...libraries], cfg, testCase.depth)

      assert.deepEqual(outcome, testCase.expected)
      if (differential && checker === tlc && !testCase.onlyNative) {
        assert.deepEqual(outcome, checkThroughApalache(folder, testCase, compiled.main!, cfg))
      }
    })
  })
}

describe('the values of built-ins in Quint', () => {
  it('are the ones that testFixture/tla/builtins.qnt expects', async () => {
    const { compiled } = await compileCase(fixtures, focused[0])
    const invariant = compiled.mainModule.declarations.find(d => d.kind === 'def' && d.name === 'q::inv')
    const evaluator = new Evaluator(compiled.table, newTraceRecorder(0, newRng()), newRng())

    const value = evaluator.evaluate((invariant as { expr: any }).expr)

    assert.deepInclude(value.unwrap(), { kind: 'bool', value: true })
  })
})
;[tlc, manyan].forEach(checker => {
  describe(`${checker.name} on the emitted TLA+`, () => {
    describeCases(checker, fixtures, focused)
    if (differential) {
      describeCases(checker, resolve(__dirname, '../../../examples'), examples)
    }
  })
})
