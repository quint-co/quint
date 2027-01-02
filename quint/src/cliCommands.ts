/**
 * The commands for the quint CLI
 *
 * See the description at:
 * https://github.com/informalsystems/quint/blob/main/doc/quint.md
 *
 * @author Igor Konnov, Gabriela Moreira, Shon Feder, Informal Systems, 2021-2025
 */

import type { ProofCheck } from './veilProofs'
import type { KeysInvariant } from './veilKeys'
import type { SymbolicSummary, SynthesisSummary } from './verifyVeil'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import * as readline from 'readline'
import { basename, dirname, resolve } from 'path'
import { cwd } from 'process'
import chalk from 'chalk'

import {
  SourceMap,
  compactSourceMap,
  parseDefOrThrow,
  parsePhase1fromText,
  parsePhase2sourceResolution,
  parsePhase3importAndNameResolution,
  parsePhase4toposort,
} from './parsing/quintParserFrontend'
import { ErrorMessage } from './ErrorMessage'

import { Either, left, mergeInMany, right } from '@sweet-monads/either'
import { EffectScheme } from './effects/base'
import { LookupTable } from './names/base'
import { ReplOptions, quintRepl } from './repl'
import { OpQualifier, QuintEx, QuintModule } from './ir/quintIr'
import { TypeScheme } from './types/base'
import { createFinders, formatError } from './errorReporter'
import { DocumentationEntry, produceDocs, toMarkdown } from './docs'
import { IdGenerator, newIdGenerator } from './idGenerator'
import { Outcome, SimulatorOptions, showTraceStatistics } from './simulation'
import { verbosity } from './verbosity'
import { fileSourceResolver } from './parsing/sourceResolver'
import { verifyWithApalacheBackend, verifyWithManyanBackend, verifyWithTlcBackend } from './verify'
import { checksProofs, keysCheckedWith, verifyWithVeilBackend } from './verifyVeil'
import { inferKeysInvariants } from './veilKeys'
import { flattenModules } from './flattening/fullFlattener'
import { AnalysisOutput, analyzeInc, analyzeModules } from './quintAnalyzer'
import { newTraceRecorder } from './runtime/trace'
import { flow, uniqWith } from 'lodash'
import { isDeepStrictEqual as isEqual } from 'node:util'
import { Maybe, just, none } from '@sweet-monads/maybe'
import { compileToTlaplus } from './compileToTlaplus'
import { Evaluator } from './runtime/impl/evaluator'
import { NameResolver } from './names/resolver'
import { convertInit } from './ir/initToPredicate'
import { findTlaplusNameCollisions } from './tlaplusNames'
import { CommandWrapper } from './rust/commandWrapper'
import {
  cliErr,
  findMainModule,
  handleMainModuleError,
  maybePrintCheckedInvariants,
  maybePrintCounterExample,
  maybePrintObservations,
  maybePrintObserved,
  notObservedErr,
  outputJson,
  outputTestErrors,
  outputTestResults,
  prepareOnTrace,
  printViolatedInvariants,
  printViolatedInvariantsByIndex,
  writeOutputToJson,
  writeToJson,
} from './cliReporting'
import {
  apalacheInputStage,
  declaredProperties,
  deriveVerbosity,
  getInvariants,
  getObservations,
  guessMainModule,
  isMatchingTest,
  mkErrorMessage,
  noTestsMatchedMessage,
  observationInvariantName,
  propertyExpr,
  propertyFlags,
  toExpr,
} from './cliHelpers'
import { fail } from 'assert'
import { newRng } from './rng'
import { TestOptions, TestResult } from './runtime/testing'

export type stage =
  | 'loading'
  | 'parsing'
  | 'typechecking'
  | 'testing'
  | 'running'
  | 'compiling'
  | 'outputting target'
  | 'documentation'

/**
 * One check of an inductive invariant. `invariant` is `q::inductiveInv` for the inductive invariant
 * itself; `status` is the backend's own word, such as `proven`, `disproven` or `unknown`.
 */
export interface InductionCheckSummary {
  invariant: string
  check: string
  status: string
}

/** The data from a ProcedureStage that may be output to --out */
interface OutputStage {
  stage: stage
  // the modules and the lookup table produced by 'parse'
  modules?: QuintModule[]
  table?: LookupTable
  // the tables produced by 'typecheck'
  types?: Map<bigint, TypeScheme>
  effects?: Map<bigint, EffectScheme>
  modes?: Map<bigint, OpQualifier>
  // Test names output produced by 'test'
  passed?: string[]
  failed?: string[]
  ignored?: string[]
  // Possible results from 'run' and 'verify'
  status?: 'ok' | 'violation' | 'observed' | 'not observed' | 'failure' | 'error'
  trace?: QuintEx[]
  seed?: bigint
  /** The invariants that a verification checks, which the Lean embedding (`lean/`) reads from a compiled spec. */
  invariants?: string[]
  /** The selected invariants violated by the reported counterexample. */
  violated?: string[]
  /** How many states a model checker explored when it found no violation. */
  exploredStates?: number
  /** With `exploredStates` from Veil's search of invariants: how many transitions it explored. */
  exploredTransitions?: number
  /**
   * With `exploredStates` from Veil's search of invariants: the steps of the longest of the shortest executions
   * that reach each state, one less than the depth that TLC reports when it runs with one worker.
   */
  diameter?: number
  /** How long a verification took, in milliseconds. */
  elapsedMs?: number
  /** The observations that a verification reached. */
  reached?: string[]
  /**
   * The checks of an inductive invariant: one per invariant and per `initializer` or action, and, for
   * an ordinary invariant that the inductive invariant must imply, one `implication`.
   */
  inductionChecks?: InductionCheckSummary[]
  /** What the proof file of `--proofs` proves of each invariant. */
  proofs?: ProofCheck[]
  /** What the invariant synthesizer of `--synthesize-invariant` found. */
  synthesis?: SynthesisSummary
  /** What the bounded check of `--symbolic` found of each invariant. */
  symbolic?: SymbolicSummary[]
  /** The invariants `m.keys() == S` that a check added to its own (`veilKeys.ts`), as Quint text. */
  addedInvariants?: string[]
  /**
   * Lean's messages about the files of the proof of `--proofs` other than its errors, such as the output of
   * `#check`.
   */
  messages?: string[]
  /** Why a procedure failed, which stderr carries when there is no `--out`. */
  message?: string
  /* Docstrings by definition name by module name */
  documentation?: Map<string, Map<string, DocumentationEntry>>
  errors?: ErrorMessage[]
  warnings?: any[] // TODO it doesn't look like this is being used for anything. Should we remove it?
  sourceCode?: Map<string, string> // Should not be printed, only used in formatting errors
  main?: string
}

export interface ProcedureStage extends OutputStage {
  args: any
}

export interface LoadedStage extends ProcedureStage {
  // Path to the source file
  path: string
  sourceCode: Map<string, string>
}

export interface ParsedStage extends LoadedStage {
  modules: QuintModule[]
  defaultModuleName: Maybe<string>
  sourceMap: SourceMap
  table: LookupTable
  resolver: NameResolver
  idGen: IdGenerator
}

export interface TypecheckedStage extends ParsedStage {
  types: Map<bigint, TypeScheme>
  effects: Map<bigint, EffectScheme>
  modes: Map<bigint, OpQualifier>
}

export interface CompiledStage extends TypecheckedStage, AnalysisOutput {
  mainModule: QuintModule
  /** The invariants that the run checks, conjoined into `q::inv` unless it checks proofs; empty when it checks none */
  invariants: string[]
  /** The observations that `observationInvariantName(i)` is the negation of */
  observations: string[]
  /** The indices in `observations` of the `--observation` names */
  stoppingObservations: number[]
  /** The invariants `m.keys() == S` that compilation adds to the main module for a check of Veil's SMT backend */
  keysInvariants: KeysInvariant[]
}

export interface TestedStage extends LoadedStage {
  // the names of the passed tests
  passed: string[]
  // the names of the failed tests
  failed: string[]
  // the names of the ignored tests
  ignored: string[]
}

// Data resulting from stages that can produce a trace
export interface TracingStage extends LoadedStage {
  trace?: QuintEx[]
}

export interface DocumentationStage extends LoadedStage {
  documentation?: Map<string, Map<string, DocumentationEntry>>
}

// A procedure stage which is guaranteed to have `errors` and `sourceCode`
export interface ErrorData extends ProcedureStage {
  errors: ErrorMessage[]
  sourceCode: Map<string, string>
}

export type ErrResult = { msg: string; stage: ErrorData }

export type CLIProcedure<Stage> = Either<ErrResult, Stage>

/** Load a file into a string
 *
 * @param args the CLI arguments parsed by yargs */
export async function load(args: any): Promise<CLIProcedure<LoadedStage>> {
  const stage: ProcedureStage = { stage: 'loading', args }
  if (existsSync(args.input)) {
    try {
      const path = resolve(cwd(), args.input)
      const sourceCode = readFileSync(path, 'utf8')
      return right({
        ...stage,
        args,
        path,
        sourceCode: new Map([[path, sourceCode]]),
        warnings: [],
      })
    } catch (err: unknown) {
      return cliErr(`file ${args.input} could not be opened due to ${err}`, {
        ...stage,
        errors: [],
        sourceCode: new Map(),
      })
    }
  } else {
    return cliErr(`file ${args.input} does not exist`, { ...stage, errors: [], sourceCode: new Map() })
  }
}

/**
 * Parse a Quint specification.
 *
 * @param loaded the procedure stage produced by `load`
 */
export async function parse(loaded: LoadedStage): Promise<CLIProcedure<ParsedStage>> {
  const { args, sourceCode, path } = loaded
  const text = sourceCode.get(path)!
  const parsing = { ...loaded, stage: 'parsing' as stage }
  const idGen = newIdGenerator()
  return flow([
    () => {
      const phase1Data = parsePhase1fromText(idGen, text, path)
      // if there is exactly one module in the original text, make it the main one
      const defaultModuleName = phase1Data.modules.length === 1 ? just(phase1Data.modules[0].name) : none()
      return { ...phase1Data, defaultModuleName }
    },
    phase1Data => {
      const resolver = fileSourceResolver(sourceCode)
      const mainPath = resolver.lookupPath(dirname(path), basename(path))
      return parsePhase2sourceResolution(idGen, resolver, mainPath, phase1Data)
    },
    phase2Data => {
      if (args.sourceMap) {
        // Write source map to the specified file
        writeToJson(args.sourceMap, compactSourceMap(phase2Data.sourceMap))
      }
      return parsePhase3importAndNameResolution(phase2Data)
    },
    phase3Data => parsePhase4toposort(phase3Data),
    phase4Data => ({ ...parsing, ...phase4Data, idGen }),
    result => {
      if (result.errors.length > 0) {
        const newErrorMessages = result.errors.map(mkErrorMessage(result.sourceMap))
        const errorMessages = parsing.errors ? parsing.errors.concat(newErrorMessages) : newErrorMessages
        return left({ msg: 'parsing failed', stage: { ...result, errors: errorMessages } })
      }

      return right(result)
    },
  ])()
}
/**
 * Check types and effects of a Quint specification.
 *
 * @param parsed the procedure stage produced by `parse`
 */
export async function typecheck(parsed: ParsedStage): Promise<CLIProcedure<TypecheckedStage>> {
  const { table, modules, sourceMap } = parsed

  const [errorMap, result] = analyzeModules(table, modules)

  const typechecking = { ...parsed, ...result, stage: 'typechecking' as stage }
  if (errorMap.length === 0) {
    return right(typechecking)
  } else {
    const errors = errorMap.map(mkErrorMessage(sourceMap))
    return cliErr('typechecking failed', { ...typechecking, errors })
  }
}

/**
 * Run REPL.
 *
 * @param argv parameters as provided by yargs
 */
export async function runRepl(argv: any) {
  let filename: string | undefined = undefined
  let moduleName: string | undefined = undefined
  if (argv.require) {
    // quint -r FILE.qnt or quint -r FILE.qnt::MODULE
    const m = /^(.*?)(?:|::([a-zA-Z_]\w*))$/.exec(argv.require)
    if (m) {
      ;[filename, moduleName] = m.slice(1, 3)
    }
  }
  const options: ReplOptions = {
    preloadFilename: filename,
    importModule: moduleName,
    replInput: argv.commands,
    verbosity: argv.quiet ? 0 : argv.verbosity,
    seed: argv.seed,
    backend: argv.backend,
  }
  quintRepl(process.stdin, process.stdout, options)
}

/**
 * Run the tests. We imitate the output of mocha.
 *
 * @param typedStage the procedure stage produced by `typecheck`
 */
/**
 * Main function to run tests.
 */
export async function runTests(prev: TypecheckedStage): Promise<CLIProcedure<TestedStage>> {
  const testing = { ...prev, stage: 'testing' as stage }
  const verbosityLevel = deriveVerbosity(prev.args)
  const mainName = guessMainModule(prev)
  const main = findMainModule(prev, mainName)

  if (!main) {
    return handleMainModuleError(prev, mainName)
  }

  const options: TestOptions = {
    testMatch: (n: string) => isMatchingTest(prev.args.match, n),
    maxSamples: prev.args.maxSamples,
    rng: newRng(prev.args.seed),
    verbosity: verbosityLevel,
    onTrace: prepareOnTrace(prev.args.input, prev.args.outItf, prev.args.nTraces, false),
  }

  const testDefs = Array.from(prev.resolver.collector.definitionsByModule.get(mainName)!.values())
    .flat()
    .filter(d => d.kind === 'def' && options.testMatch(d.name))

  // An empty selection used to print only the module name and exit 0, so CI
  // could not tell a passing suite from one that selected nothing (#2056).
  if (testDefs.length === 0) {
    const message = noTestsMatchedMessage(prev.args.match)
    return cliErr(message, {
      ...testing,
      passed: [],
      failed: [],
      ignored: [],
      // `msg` is printed on stderr and dropped when `--out` is set. Other CLI
      // failures put the diagnostic in `errors`, which is what `--out` writes.
      errors: [{ explanation: message, locs: [] }],
    })
  }

  const startMs = Date.now()

  if (verbosity.hasResults(verbosityLevel)) {
    console.log(`\n  ${mainName}`)
  }

  let results: TestResult[]

  if (prev.args.backend === 'rust') {
    const commandWrapper = new CommandWrapper(verbosityLevel)
    results = []
    for (const [index, def] of testDefs.entries()) {
      const result = await commandWrapper.test(
        def,
        prev.table,
        prev.args.seed,
        options.maxSamples,
        index,
        options.onTrace
      )
      results.push(result)
    }
  } else {
    const evaluator = new Evaluator(prev.table, newTraceRecorder(verbosityLevel, options.rng, 1), options.rng)
    results = testDefs.map((def, index) => evaluator.test(def, options.maxSamples, index, options.onTrace))
  }

  const elapsedMs = Date.now() - startMs
  outputTestResults(results, verbosityLevel, elapsedMs)

  const passed = results.filter(r => r.status === 'passed')
  const failed = results.filter(r => r.status === 'failed')
  const ignored = results.filter(r => r.status === 'ignored')

  const stage = {
    ...testing,
    passed: passed.map(r => r.name),
    failed: failed.map(r => r.name),
    ignored: ignored.map(r => r.name),
    errors: [],
  }

  if (failed.length === 0) {
    return right(stage)
  }

  outputTestErrors(stage, verbosityLevel, failed)

  return cliErr('Tests failed', stage)
}

/**
 * Run the simulator.
 *
 * @param prev the procedure stage produced by `typecheck`
 */
export async function runSimulator(prev: TypecheckedStage): Promise<CLIProcedure<TracingStage>> {
  const simulator = { ...prev, stage: 'running' as stage }
  const startMs = Date.now()
  // Verboity level controls how much of the output is shown
  const verbosityLevel = deriveVerbosity(prev.args)
  const mainName = guessMainModule(prev)
  const main = prev.modules.find(m => m.name === mainName)
  if (!main) {
    return handleMainModuleError(prev, mainName)
  }

  const rng = newRng(prev.args.seed)

  // We use:
  // - 'invariantString' as the combined invariant string for the simulator to check
  // - 'individualInvariants' for reporting which specific invariants were violated
  const [invariantString, invariantsList] = getInvariants(prev.args, declaredProperties(prev, mainName, 'invariant'))
  const individualInvariants = invariantsList.length > 0 ? invariantsList : ['true']

  const { allObservations, stoppingObservations } = getObservations(
    prev.args,
    declaredProperties(prev, mainName, 'observation')
  )
  const stopping = stoppingObservations.map(i => allObservations[i])
  if (prev.args.witnesses.length > 0) {
    console.warn(
      chalk.yellow(
        'Warning: --witnesses is deprecated. Declare observation definitions in the spec, or use --observation to stop at the first trace that reaches one.'
      )
    )
  }

  const options: SimulatorOptions = {
    init: prev.args.init,
    step: prev.args.step,
    invariant: invariantString,
    individualInvariants: individualInvariants,
    maxSamples: prev.args.maxSamples,
    maxSteps: prev.args.maxSteps,
    rng,
    verbosity: verbosityLevel,
    storeMetadata: prev.args.mbt,
    hideVars: prev.args.hide || [],
    numberOfTraces: prev.args.nTraces,
    onTrace: prepareOnTrace(prev.args.input, prev.args.outItf, prev.args.nTraces, prev.args.mbt),
  }
  if (stopping.length > 0) {
    // A run that looks for an observation writes no trace that neither reaches it nor violates an invariant
    const writeTrace = options.onTrace!
    options.onTrace = (index, status, ...rest) => {
      if (status !== 'ok') {
        writeTrace(index, status, ...rest)
      }
    }
  }

  const recorder = newTraceRecorder(options.verbosity, options.rng, options.numberOfTraces)

  // Each property is resolved on its own first, so that an error names the flag that gave it
  const flags = propertyFlags(prev.args)
  const argsParsingResult = mergeInMany(
    [...invariantsList, ...allObservations].map(e => propertyExpr(prev, flags.get(e), e))
  ).chain(() =>
    mergeInMany([
      toExpr(prev, prev.args.init, { kind: 'action', flag: 'init' }),
      toExpr(prev, prev.args.step, { kind: 'action', flag: 'step' }),
      ...[invariantString, ...allObservations].map(e => toExpr(prev, e)),
    ])
  )
  if (argsParsingResult.isLeft()) {
    return cliErr('Argument error', {
      ...simulator,
      errors: argsParsingResult.value.map(mkErrorMessage(new Map())),
    })
  }
  const [init, step, invariant, ...observations] = argsParsingResult.value

  let outcome: Outcome
  if (prev.args.backend == 'rust') {
    const individualInvariantsResult = mergeInMany(individualInvariants.map(inv => toExpr(prev, inv)))
    if (individualInvariantsResult.isLeft()) {
      return cliErr('Argument error', {
        ...simulator,
        errors: individualInvariantsResult.value.map(mkErrorMessage(new Map())),
      })
    }

    const commandWrapper = new CommandWrapper(verbosityLevel)
    const nThreads = Math.min(prev.args.maxSamples, prev.args.nThreads)
    outcome = await commandWrapper.simulate(
      {
        modules: [],
        table: prev.resolver.table,
        main: mainName,
        init,
        step,
        invariants: individualInvariantsResult.value,
        observations,
      },
      prev.path,
      prev.args.maxSamples,
      prev.args.maxSteps,
      prev.args.nTraces ?? 1,
      nThreads,
      stoppingObservations,
      prev.args.seed,
      prev.args.mbt,
      options.onTrace
    )
  } else {
    // Use the typescript simulator
    const evaluator = new Evaluator(prev.resolver.table, recorder, options.rng, options.storeMetadata)
    outcome = evaluator.simulate(
      init,
      step,
      invariant,
      observations,
      stoppingObservations,
      prev.args.maxSamples,
      prev.args.maxSteps,
      prev.args.nTraces ?? 1,
      options.onTrace
    )
  }

  const elapsedMs = Date.now() - startMs
  const timing = chalk.gray(`(${elapsedMs}ms at ${Math.round((1000 * outcome.samples) / elapsedMs)} traces/second).`)

  simulator.seed = outcome.bestTraces[0]?.seed
  const states = outcome.bestTraces[0]?.states
  const diagnostics = outcome.bestTraces[0]?.diagnostics || []
  const pendingDiagnostics = outcome.bestTraces[0]?.pendingDiagnostics
  const frames = recorder.bestTraces[0]?.frame?.subframes

  // A run that reached none of its `--observation` names has no trace worth showing
  const notObserved = outcome.status === 'ok' && stopping.length > 0
  if (states && states.length > 0 && !notObserved) {
    maybePrintCounterExample(verbosityLevel, states, diagnostics, frames, prev.args.hide || [], pendingDiagnostics)
  }

  switch (outcome.status) {
    case 'error':
      if (verbosity.hasResults(verbosityLevel)) {
        console.log(chalk.red(`[error]`) + ' Runtime error ' + timing)
      }
      return cliErr('Runtime error', {
        ...simulator,
        status: outcome.status,
        seed: simulator.seed,
        trace: states,
        errors: outcome.errors.map(mkErrorMessage(prev.sourceMap)),
      })

    case 'ok': {
      if (notObserved) {
        const result = notObservedErr(verbosityLevel, simulator, stopping, 'No trace reached', timing)
        maybePrintCheckedInvariants(verbosityLevel, invariantsList)
        if (verbosity.hasHints(verbosityLevel)) {
          console.log(chalk.gray('You may increase --max-samples and --max-steps.'))
        }
        maybePrintObservations(verbosityLevel, outcome, allObservations)
        return result
      }

      const unobserved = allObservations.filter((_, i) => outcome.observingTraces[i] === 0)
      if (verbosity.hasResults(verbosityLevel)) {
        if (unobserved.length > 0) {
          console.log(
            chalk.yellow('[warning]') +
              ' No violation found, but no trace reached ' +
              unobserved.map(o => chalk.yellow(o)).join(', ') +
              ' ' +
              timing
          )
        } else {
          console.log(chalk.green('[ok]') + ' No violation found ' + timing)
        }
      }
      maybePrintCheckedInvariants(verbosityLevel, invariantsList)
      if (verbosity.hasHints(verbosityLevel)) {
        console.log(chalk.gray(showTraceStatistics(outcome.traceStatistics)))
        console.log(chalk.gray('You may increase --max-samples and --max-steps.'))
        console.log(chalk.gray('Use --verbosity to produce more (or less) output.'))
      }
      maybePrintObservations(verbosityLevel, outcome, allObservations)

      return right({
        ...simulator,
        status: outcome.status,
        trace: states,
      })
    }

    case 'observed':
      maybePrintObserved(
        verbosityLevel,
        outcome.stoppedByObservations.map(i => allObservations[i]),
        timing
      )
      maybePrintCheckedInvariants(verbosityLevel, invariantsList)
      maybePrintObservations(verbosityLevel, outcome, allObservations)

      return right({
        ...simulator,
        status: outcome.status,
        trace: states,
      })

    case 'violation':
      if (verbosity.hasResults(verbosityLevel)) {
        console.log(chalk.red(`[violation]`) + ' Found an issue ' + timing)

        // Use Rust-provided violated invariants if available, otherwise fall back to TS evaluation
        if (prev.args.backend === 'rust' && outcome.violatedInvariants.length > 0) {
          printViolatedInvariantsByIndex(outcome.violatedInvariants, invariantsList)
        } else {
          printViolatedInvariants(states[states.length - 1], invariantsList, prev)
        }
      }

      if (verbosity.hasHints(verbosityLevel)) {
        console.log(chalk.gray('Use --verbosity=3 to show executions.'))
      }

      maybePrintObservations(verbosityLevel, outcome, allObservations)

      return cliErr('Invariant violated', {
        ...simulator,
        status: outcome.status,
        trace: states,
        errors: [],
      })
  }
}

/**  Compile to a flattened module, that includes the special q::* declarations
 *
 * @param typechecked the output of a preceding type checking stage
 */
export async function compile(typechecked: TypecheckedStage): Promise<CLIProcedure<CompiledStage>> {
  const args = typechecked.args
  const mainName = guessMainModule(typechecked)
  const main = typechecked.modules.find(m => m.name === mainName)
  if (!main) {
    return cliErr(`module ${mainName} does not exist`, { ...typechecked, errors: [], sourceCode: new Map() })
  }

  const extraDefsAsText: string[] = []

  // init/step are required for TLA+ and verification (default to 'init'/'step'),
  // but optional for JSON compilation (#1584).
  // When flattening, init/step are needed: imported definitions
  // are only included if referenced, so without q::init/q::step,
  // definitions from imported modules would be silently dropped.
  if (args.target !== 'json' || args.flatten !== false) {
    args.init = args.init ?? 'init'
    args.step = args.step ?? 'step'
  }

  for (const [name, flag] of [
    [args.init, 'init'],
    [args.step, 'step'],
  ] as const) {
    if (name === undefined) continue
    const checkResult = toExpr(typechecked, name, { kind: 'action', flag })
    if (checkResult.isLeft()) {
      return cliErr('Argument error', {
        ...typechecked,
        errors: [checkResult.value].map(mkErrorMessage(new Map())),
      })
    }
    extraDefsAsText.push(`action q::${flag} = ${name}`)
  }

  const [invariantString, invariantsList] = getInvariants(
    typechecked.args,
    declaredProperties(typechecked, mainName, 'invariant')
  )
  // A check of proofs states each invariant itself, and the spec that it loads is the same whichever ones it checks.
  if (invariantsList.length > 0 && !checksProofs(args)) {
    extraDefsAsText.push(`val q::inv = and(${invariantString})`)
  }

  // The declared observations are compiled only to be searched for, which `verify` does with `--search-observations`
  const { allObservations, stoppingObservations } = getObservations(
    typechecked.args,
    args.searchObservations ? declaredProperties(typechecked, mainName, 'observation') : []
  )

  // Each property is resolved on its own first, so that an error names the flag that gave it. An `--invariant` may
  // list several invariants separated by commas, which `and` takes as arguments.
  const flags = propertyFlags(args)
  const propertiesResult = mergeInMany([
    ...invariantsList.map(e => propertyExpr(typechecked, flags.get(e), `and(${e})`)),
    ...allObservations.map(e => propertyExpr(typechecked, flags.get(e), e)),
  ])
  if (propertiesResult.isLeft()) {
    return cliErr('Argument error', {
      ...typechecked,
      errors: propertiesResult.value.map(mkErrorMessage(new Map())),
    })
  }

  allObservations.forEach((observation, i) => {
    extraDefsAsText.push(`val ${observationInvariantName(i)} = not(${observation})`)
  })
  const properties = { invariants: invariantsList, observations: allObservations, stoppingObservations }

  if (args.inductiveInvariant) {
    extraDefsAsText.push(`val q::inductiveInv = ${args.inductiveInvariant}`)
  }

  if (args.temporal) {
    extraDefsAsText.push(`temporal q::temporalProps = and(${args.temporal})`)
  }

  const checked = keysCheckedWith(args, invariantsList)
  const keysInvariants = checked === undefined ? [] : inferKeysInvariants(typechecked, args.init, args.step, checked)
  keysInvariants.forEach(k => extraDefsAsText.push(`val ${k.name} = ${k.text}`))
  // The initializer of the phase that checks the ordinary invariants, which the inductive invariant must imply.
  if (args.inductiveInvariant && keysInvariants.length > 0) {
    extraDefsAsText.push(
      `val q::inductiveInvWithKeys = and(q::inductiveInv, ${keysInvariants.map(k => k.name).join(', ')})`
    )
  }

  const extraDefs = extraDefsAsText.map(d => parseDefOrThrow(d, typechecked.idGen, new Map()))
  main.declarations.push(...extraDefs)

  // We have to update the lookup table and analysis result with the new definitions. This is not ideal, and the problem
  // is that is hard to add this definitions in the proper stage, in our current setup. We should try to tackle this
  // while solving #1052.
  const resolutionResult = parsePhase3importAndNameResolution({ ...typechecked, errors: [] })
  if (resolutionResult.errors.length > 0) {
    const errors = resolutionResult.errors.map(mkErrorMessage(typechecked.sourceMap))
    return cliErr('name resolution failed', { ...typechecked, errors })
  }

  typechecked.table = resolutionResult.table
  analyzeInc(typechecked, typechecked.table, extraDefs)

  // CANNOT be `if (!args.flatten)`, we need to make sure it's a boolean value
  // Also skip flattening for the veil backend: it uses the lookup table directly and doesn't need a flat module.
  if (args.flatten === false || args.backend === 'veil') {
    if (args.target === 'tlaplus') {
      console.warn(chalk.yellow('Warning: flattening is required for TLA+ output, ignoring --flatten=false option.'))
    } else {
      // Early return with the original (unflattened) module and its fields
      return right({
        ...typechecked,
        ...properties,
        keysInvariants,
        mainModule: main,
        main: mainName,
        stage: 'compiling',
      })
    }
  }

  // Flatten modules, replacing instances, imports and exports with their definitions
  const { flattenedModules, flattenedTable, flattenedAnalysis } = flattenModules(
    typechecked.modules,
    typechecked.table,
    typechecked.idGen,
    typechecked.sourceMap,
    typechecked
  )

  // Pick the main module
  const flatMain = flattenedModules.find(m => m.name === mainName)!

  return right({
    ...typechecked,
    ...flattenedAnalysis,
    ...properties,
    keysInvariants,
    mainModule: flatMain,
    table: flattenedTable,
    main: mainName,
    stage: 'compiling',
  })
}

/**
 * Verify a spec via a model checker (Apalache, TLC, Manyan or Veil).
 *
 * @param prev the procedure stage produced by `typecheck`
 */
export async function verifySpec(prev: CompiledStage): Promise<CLIProcedure<TracingStage>> {
  const verifying: TracingStage = { ...prev, stage: 'verifying' as stage }
  const verbosityLevel = deriveVerbosity(prev.args)

  const veilOnly = prev.args.trustSmt
    ? '--trust-smt'
    : prev.args.synthesizeInvariant !== undefined
    ? '--synthesize-invariant'
    : prev.args.symbolic
    ? '--symbolic'
    : prev.args.proofs !== undefined
    ? '--proofs'
    : prev.args.stateConstraints && prev.args.stateConstraints.length > 0
    ? '--state-constraints'
    : prev.args.mbt
    ? '--mbt'
    : undefined
  if (veilOnly !== undefined && prev.args.backend !== 'veil') {
    const scope = veilOnly === '--trust-smt' ? 'a Veil proof check' : '--backend veil'
    return cliErr(`${veilOnly} applies only to ${scope}`, { ...verifying, errors: [] })
  }

  if (prev.args.manyanBackend !== undefined && prev.args.backend !== 'manyan') {
    return cliErr('--manyan-backend applies only to --backend manyan', { ...verifying, errors: [] })
  }

  // Warn when using temporal properties with Apalache, which has only experimental support
  if (prev.args.temporal && !['tlc', 'manyan', 'veil'].includes(prev.args.backend)) {
    console.warn(
      chalk.yellow(
        '\n  WARNING: Apalache has experimental support for temporal properties and might give incorrect results.\n' +
          '  Consider using --backend tlc, which fully supports temporal properties.\n'
      )
    )

    const confirmed = await askUserYesNo('Do you want to proceed with Apalache anyway? (y/N) ')
    if (!confirmed) {
      return cliErr('Aborted: re-run with --backend tlc for full temporal property support', {
        ...verifying,
        errors: [],
        sourceCode: prev.sourceCode,
      })
    }
  }

  if (prev.args.backend === 'tlc') {
    return verifyWithTlcBackend(prev, verifying, verbosityLevel)
  }
  if (prev.args.backend === 'manyan') {
    return verifyWithManyanBackend(prev, verifying, verbosityLevel)
  }
  if (prev.args.backend === 'veil') {
    return verifyWithVeilBackend(prev, verifying, verbosityLevel)
  }
  return verifyWithApalacheBackend(prev, verifying, verbosityLevel)
}

/** Output a compiled spec in the requested format to --out or stdout.
 *
 * @param compiled The result of a preceding compile stage
 */
export async function outputCompilationTarget(compiled: CompiledStage): Promise<CLIProcedure<CompiledStage>> {
  const stage = 'outputting target'
  const args = compiled.args
  const verbosityLevel = deriveVerbosity(args)
  const target = (compiled.args.target as string).toLowerCase()
  const targetFile: string | undefined = target === 'tlaplus' ? args.out : undefined
  if (target === 'tlaplus' && args.out !== undefined) {
    // Reserve the target before conversion or backend execution; error stages must never write JSON there.
    compiled = { ...compiled, args: { ...args, out: undefined } }
  }

  const removeRuns = (module: QuintModule): QuintModule => {
    return { ...module, declarations: module.declarations.filter(d => d.kind !== 'def' || d.qualifier !== 'run') }
  }

  const main =
    target == 'tlaplus'
      ? convertInit(removeRuns(compiled.mainModule), compiled.table, compiled.modes)
      : right(compiled.mainModule)

  if (main.isLeft()) {
    return cliErr('Failed to convert init to predicate', {
      ...compiled,
      errors: main.value.map(mkErrorMessage(compiled.sourceMap)),
    })
  }

  const outputStage = { ...compiled, modules: [main.value], table: compiled.table }
  switch (target) {
    case 'json':
      if (args.out) writeOutputToJson(args.out, outputStage)
      else await outputJson(outputStage, process.stdout)
      // The target has already been written; outputResult must not overwrite it.
      return right({ ...compiled, args: { ...args, out: undefined } })
    case 'tlaplus': {
      const apalacheStage = apalacheInputStage(compiled, main.value)
      if (apalacheStage.isLeft()) {
        return left(apalacheStage.value)
      }
      const collisions = findTlaplusNameCollisions(apalacheStage.value.modules[0])
      if (collisions.length > 0) {
        return cliErr('Names collide in TLA+', {
          ...compiled,
          errors: collisions.map(mkErrorMessage(compiled.sourceMap)),
        })
      }
      const toTlaResult = await compileToTlaplus(
        args.serverEndpoint,
        args.apalacheVersion,
        apalacheStage.value,
        verbosityLevel
      )

      return toTlaResult
        .mapRight(tla => {
          if (targetFile) writeFileSync(targetFile, tla)
          else process.stdout.write(tla)
          return compiled
        })
        .mapLeft(err => {
          return {
            msg: err.explanation,
            stage: { ...compiled, stage, status: 'error', errors: err.errors },
          }
        })
    }
    default:
      // This is validated in the arg parsing
      fail(`Invalid option for --target`)
  }
}

function exitAfterFlush(code: number): void {
  // process.exit() drops output not yet written to stdout/stderr (e.g. when piped)
  if (process.stdout.writableLength > 0 || process.stderr.writableLength > 0) {
    process.stdout.write('', () => {
      process.stderr.write('', () => {
        process.exit(code)
      })
    })
  } else {
    process.exit(code)
  }
}

/** Write stage JSON to --out for non-TLA commands. A TLA destination is reserved for generated code.
 * Otherwise, report stage errors to stderr.
 */
export function outputResult(result: CLIProcedure<ProcedureStage>): void {
  result
    .map(stage => {
      const verbosityLevel = deriveVerbosity(stage.args)
      if (stage.args.out && String(stage.args.target ?? '').toLowerCase() !== 'tlaplus') {
        writeOutputToJson(stage.args.out, stage)
      } else if (!stage.args.outItf && stage.seed && verbosity.hasResults(verbosityLevel)) {
        const backend = stage.args.backend ?? 'typescript'
        console.log(chalk.gray(`Use --seed=0x${stage.seed.toString(16)} --backend=${backend} to reproduce.`))
      }

      exitAfterFlush(0)
    })
    .mapLeft(({ msg, stage }) => {
      const { args, errors, sourceCode } = stage
      const verbosityLevel = deriveVerbosity(args)
      if (args.out && String(args.target ?? '').toLowerCase() !== 'tlaplus') {
        writeOutputToJson(args.out, { ...stage, message: msg })
      } else {
        const finders = createFinders(sourceCode!)
        const formattedErrors = uniqWith(errors, isEqual).map(err => formatError(sourceCode, finders, err))
        formattedErrors.forEach(text => console.error(text))
        if (!stage.args.outItf && stage.seed && verbosity.hasResults(verbosityLevel)) {
          const backend = stage.args.backend ?? 'typescript'
          console.log(chalk.gray(`Use --seed=0x${stage.seed.toString(16)} --backend=${backend} to reproduce.`))
        }
        // A diagnostic with no source location formats as `error: ${explanation}`.
        // When that text is already `msg`, printing the summary again would repeat it.
        if (!formattedErrors.includes(`error: ${msg}`)) {
          console.error(`error: ${msg}`)
        }
      }
      exitAfterFlush(1)
    })
}

/**
 * Produces documentation from docstrings in a Quint specification.
 *
 * @param loaded the procedure stage produced by `load`
 */
export async function docs(loaded: LoadedStage): Promise<CLIProcedure<DocumentationStage>> {
  const { sourceCode, path } = loaded
  const text = sourceCode.get(path)!
  const parsing = { ...loaded, stage: 'documentation' as stage }
  const phase1Data = parsePhase1fromText(newIdGenerator(), text, path)
  const allEntries: [string, Map<string, DocumentationEntry>][] = phase1Data.modules.map(module => {
    const documentationEntries = produceDocs(module)
    const title = `# Documentation for ${module.name}\n\n`
    const markdown = title + [...documentationEntries.values()].map(toMarkdown).join('\n\n')
    console.log(markdown)

    return [module.name, documentationEntries]
  })

  if (phase1Data.errors.length > 0) {
    const newErrorMessages = phase1Data.errors.map(mkErrorMessage(phase1Data.sourceMap))
    const errorMessages = parsing.errors ? parsing.errors.concat(newErrorMessages) : newErrorMessages
    return left({ msg: 'parsing failed', stage: { ...parsing, errors: errorMessages } })
  }

  return right({ ...parsing, documentation: new Map(allEntries) })
}

/**
 * Prompt the user with a yes/no question on the terminal. Defaults to "no".
 */
function askUserYesNo(question: string): Promise<boolean> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stderr,
  })
  return new Promise(resolve => {
    rl.question(chalk.yellow(question), answer => {
      rl.close()
      resolve(answer.trim().toLowerCase() === 'y')
    })
  })
}
