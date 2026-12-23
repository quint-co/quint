/* ----------------------------------------------------------------------------------
 * Copyright 2025 Informal Systems
 * SPDX-FileCopyrightText: Copyright (c) 2026 vDL Digital Ventures GmbH
 * Licensed under the Apache License, Version 2.0.
 * See LICENSE in the project root for license information.
 * --------------------------------------------------------------------------------- */

/**
 * Core verification functionality
 *
 * @author Yassine Boukhari, 2025
 *
 * @module
 */

import chalk from 'chalk'
import { QuintEx, QuintModule } from './ir/quintIr'
import { ApalacheResult, ServerEndpoint, connect, createConfig, fetchApalache } from './apalache'
import { TlcResult, loadTlcConfig, verify as runTlc } from './tlc'
import { apalacheSpecJson, compileToTlaplus } from './compileToTlaplus'
import { convertInit } from './ir/initToPredicate'
import { findTlaplusNameCollisions, tlaplusName } from './tlaplusNames'
import {
  CheckerJob,
  CheckerOutcome,
  CheckerStats,
  checkerOptions,
  experimentalCapabilities,
  normalizeItfTrace,
  resolveChecker,
  runChecker,
  unsupportedCheck,
} from './checkerProtocol'
import { communityModuleFiles } from './tla/communityModules'
import { TlaModuleFile, emitTlaplus, tlaIdentifier } from './tla/emitTlaplus'
import { inlineAliasesInType } from './types/aliasInliner'
import { CLIProcedure, CompiledStage, TracingStage } from './cliCommands'
import {
  cliErr,
  elapsed,
  maybePrintObservationReachability,
  notObservedErr,
  printInductiveInvariantProgress,
  processApalacheResult,
  processObservedResult,
  processTlcResult,
} from './cliReporting'
import {
  PLACEHOLDERS,
  apalacheInputStage,
  askUserYesNo,
  declaredProperties,
  guessMainModule,
  loadApalacheConfig,
  mkErrorMessage,
  observationInvariantName,
  toExpr,
} from './cliHelpers'
import { verbosity } from './verbosity'
import { Either, left, mergeInMany, right } from '@sweet-monads/either'
import { ObservationRound, searchObservations } from './observationSearch'
import { findSatisfiedObservations, findViolatedInvariants } from './rust/invariantsReporter'
import { unreachable } from './util'
import { LookupTable } from './names/base'

// --------------------------------------------------------------------------------
// TLC
// --------------------------------------------------------------------------------

/** Check names after preparing the module for the emitter that will translate it. */
function inputForTlaplus(
  prev: CompiledStage,
  verifying: TracingStage,
  emitter: 'apalache' | 'native'
): CLIProcedure<CompiledStage> {
  const removeRuns = (module: QuintModule): QuintModule => {
    return { ...module, declarations: module.declarations.filter(d => d.kind !== 'def' || d.qualifier !== 'run') }
  }
  const mainModule = convertInit(removeRuns(prev.mainModule), prev.table, prev.modes)
  if (mainModule.isLeft()) {
    return cliErr('Failed to convert init to predicate', {
      ...verifying,
      errors: mainModule.value.map(mkErrorMessage(prev.sourceMap)),
    })
  }

  const verifyingFlat =
    emitter === 'apalache'
      ? apalacheInputStage(prev, mainModule.value)
      : right({ ...prev, modules: [mainModule.value] })
  if (verifyingFlat.isLeft()) {
    return left(verifyingFlat.value)
  }

  const collisions = findTlaplusNameCollisions(verifyingFlat.value.modules[0])
  if (collisions.length > 0) {
    return cliErr('Names collide in TLA+', {
      ...verifying,
      errors: collisions.map(mkErrorMessage(prev.sourceMap)),
    })
  }
  return verifyingFlat
}

export async function verifyWithTlcBackend(
  prev: CompiledStage,
  verifying: TracingStage,
  verbosityLevel: number
): Promise<CLIProcedure<TracingStage>> {
  const args = prev.args
  const verifyingFlat = inputForTlaplus(prev, verifying, 'apalache')
  if (verifyingFlat.isLeft()) {
    return left(verifyingFlat.value)
  }

  if (verbosity.hasProgress(verbosityLevel)) {
    console.log(chalk.green('[TLC]') + ' Compiling to TLA+ (via Apalache)...')
  }

  const tlaResult = await compileToTlaplus(
    args.serverEndpoint,
    args.apalacheVersion,
    verifyingFlat.value,
    verbosityLevel
  )

  if (tlaResult.isLeft()) {
    return cliErr(tlaResult.value.explanation, { ...verifying, errors: tlaResult.value.errors })
  }

  const tlcRuntimeConfig = loadTlcConfig(args.tlcConfig)

  // Ensure the Apalache distribution is available locally (TLC needs the JAR)
  const distResult = await fetchApalache(args.apalacheVersion, verbosityLevel)
  if (distResult.isLeft()) {
    return cliErr('error', { ...verifying, errors: distResult.value.errors })
  }

  if (verbosity.hasProgress(verbosityLevel)) {
    console.log(chalk.green('[TLC]') + ' Running TLC model checker...\n')
  }

  const startMs = Date.now()
  const tlcResult = await runTlc(
    {
      tlaCode: tlaResult.value,
      moduleName: prev.main!,
      invariants: firstPassInvariants(prev),
      hasTemporal: !!args.temporal,
    },
    args.apalacheVersion,
    tlcRuntimeConfig,
    verbosityLevel
  )

  const stopping = prev.stoppingObservations.map(i => prev.observations[i])
  const unreached = 'No reachable state satisfies'
  if (stopping.length > 0) {
    if (tlcResult.isRight()) {
      return notObservedErr(verbosityLevel, verifying, stopping, unreached, elapsed(startMs))
    }
    const round = tlcObservationRound(tlcResult, prev.stoppingObservations)
    if (round.kind === 'reached') {
      const observed = round.observations.map(i => prev.observations[i])
      return processObservedResult(undefined, observed, startMs, verbosityLevel, verifying)
    }
  }

  const result = processTlcResult(tlcResult, startMs, verbosityLevel, verifying)
  const tlaCode = tlaResult.value
  return searchObservationsOnceVerified(prev, verbosityLevel, result, '[TLC]', unreached, async remaining => {
    const config = {
      tlaCode,
      moduleName: prev.main!,
      invariants: remaining.map(observationInvariantName),
      hasTemporal: false,
    }
    return tlcObservationRound(await runTlc(config, args.apalacheVersion, tlcRuntimeConfig, verbosityLevel), remaining)
  })
}

/**
 * Interpret a TLC run that checked the invariants `observationInvariantName(i)` for
 * the indices in `remaining`.
 */
export function tlcObservationRound(res: TlcResult<void>, remaining: number[]): ObservationRound {
  if (res.isRight()) {
    return { kind: 'unreachable' }
  }
  const index = remaining.find(i => observationInvariantName(i) === res.value.violatedInvariant)
  if (!res.value.isViolation || index === undefined) {
    return { kind: 'error', message: res.value.explanation }
  }
  return { kind: 'reached', observations: [index] }
}

// --------------------------------------------------------------------------------
// TLA+ checker standard
// --------------------------------------------------------------------------------

/** The name, in a manifest's `inputFormats`, of the JSON that `apalacheSpecJson` gives for the main module */
const QUINT_IR_FORMAT = 'quint-ir'

/**
 * Verify with the model checker that `--backend` names by a URL or an install folder,
 * through the TLA+ checker standard.
 */
export async function verifyWithCheckerBackend(
  prev: CompiledStage,
  verifying: TracingStage,
  verbosityLevel: number
): Promise<CLIProcedure<TracingStage>> {
  const args = prev.args
  const fail = (message: string): CLIProcedure<TracingStage> => cliErr(message, { ...verifying, errors: [] })
  if (args.inductiveInvariant) {
    return fail('--inductive-invariant applies only to --backend apalache and --backend veil')
  }

  const resolved = await resolveChecker(args.backend, args.backendVersion, {
    install: args.installBackend,
    ask: process.stdin.isTTY ? askUserYesNo : undefined,
  })
  if (resolved.isLeft()) {
    return fail(resolved.value)
  }
  const checker = resolved.value
  const backendTag = `[${checker.manifest.name}]`

  const options = checkerOptions(checker.manifest, args.backendOption ?? [])
  if (options.isLeft()) {
    return fail(options.value)
  }

  // A checker that reads the Quint IR gets it instead of TLA+, with the names of Quint
  const quintIr = checker.manifest.inputFormats?.includes(QUINT_IR_FORMAT) ?? false
  const checkerName = quintIr ? (name: string) => name : tlaplusName
  const config = {
    init: checkerName('q::init'),
    step: checkerName('q::step'),
    temporal: args.temporal ? checkerName('q::temporalProps') : undefined,
  }
  const firstPass = firstPassInvariants(prev)
  // Refused here as well as by `runChecker`, so that the spec is not compiled for a check that cannot run
  const everyCheck = {
    ...config,
    invariants: [...firstPass, ...prev.observations.map((_, i) => observationInvariantName(i))],
  }
  const unsupported = unsupportedCheck(checker.manifest, everyCheck)
  if (unsupported !== undefined) {
    return fail(unsupported)
  }
  const experimental = experimentalCapabilities(checker.manifest, everyCheck)
  if (experimental.length > 0) {
    console.warn(
      chalk.yellow(
        `\n  WARNING: ${checker.manifest.name} has experimental support for the ${
          experimental.length > 1 ? 'capabilities' : 'capability'
        } ${experimental.join(', ')} and might give incorrect results.\n`
      )
    )
  }

  let model: Pick<CheckerJob, 'modules' | 'input'>
  if (quintIr) {
    const ir = apalacheSpecJson({ ...prev, modules: [prev.mainModule] })
    if (ir.isLeft()) {
      return cliErr(ir.value.explanation, { ...verifying, errors: ir.value.errors })
    }
    const module = prev.mainModule.name
    model = {
      modules: [],
      input: { module, format: QUINT_IR_FORMAT, file: `${module}.qnt.json`, text: ir.value },
    }
  } else {
    const input = inputForTlaplus(prev, verifying, 'native')
    if (input.isLeft()) {
      return left(input.value)
    }
    const emitted = emitTlaplus(input.value.modules[0], input.value.types)
    if (emitted.isLeft()) {
      return cliErr('Failed to translate to TLA+', {
        ...verifying,
        errors: emitted.value.map(mkErrorMessage(prev.sourceMap)),
      })
    }
    const { root, extended } = emitted.value
    const libraries = extended.length > 0 ? await communityModuleFiles(extended) : right<string, TlaModuleFile[]>([])
    if (libraries.isLeft()) {
      return fail(`Could not get the TLA+ Community Modules: ${libraries.value}`)
    }
    model = { modules: [root, ...libraries.value] }
  }

  const variables = new Map(
    prev.mainModule.declarations.flatMap(d => {
      const scheme = prev.types.get(d.id)
      return d.kind !== 'var' || scheme === undefined
        ? []
        : [
            [
              quintIr ? d.name : tlaIdentifier(d.name),
              { name: d.name, type: inlineAliasesInType(scheme.type, prev.table) },
            ] as const,
          ]
    })
  )

  /**
   * The outcome of checking the invariants `invariants`, given by their Quint names, with the first
   * violation in Quint's terms. The property that a violation breaks is found by its name: a checker
   * may give a temporal property that a finite trace breaks the kind `invariant`.
   */
  const check = async (invariants: string[], temporal?: string) => {
    const outcome = await runChecker(
      checker,
      {
        ...config,
        temporal,
        invariants: invariants.map(checkerName),
        ...model,
        options: options.value,
      },
      verbosityLevel
    )
    const verdict = outcome.chain((o): Either<string, Exclude<CheckerOutcome, { status: 'unknown' }>> => {
      const warnings = [
        ...o.warnings,
        ...(o.status === 'ok' && o.search !== 'exhaustive' && o.search !== 'proof'
          ? [`the search was ${o.search}, so a violation may exist in the states that it did not visit`]
          : []),
      ]
      warnings.forEach(warning => console.warn(chalk.yellow(`${backendTag} WARNING: ${warning}`)))
      return o.status !== 'unknown'
        ? right(o)
        : left(
            `The checker ${checker.manifest.name} ${checker.manifest.version} stopped without a verdict (${o.reason})` +
              (o.message === undefined ? '' : `: ${o.message}`) +
              (o.stats.distinctStates === undefined ? '' : `, after it explored ${o.stats.distinctStates} states`)
          )
    })
    return verdict.map(o => {
      if (o.status === 'ok') {
        return { stats: o.stats, violation: undefined }
      }
      const violation = o.violations[0]
      return {
        stats: {} as CheckerStats,
        violation: {
          kind: temporal !== undefined && violation.name === temporal ? 'temporal' : violation.kind,
          invariant: invariants.find(i => checkerName(i) === violation.name),
          // A checker may be unable to tell which property broke, and the states of the trace then tell
          named: violation.name !== undefined,
          trace: violation.trace && normalizeItfTrace(violation.trace, variables),
        },
      }
    })
  }

  if (verbosity.hasProgress(verbosityLevel)) {
    console.log(chalk.green(backendTag) + ` Running ${checker.manifest.name} ${checker.manifest.version}...`)
  }
  const startMs = Date.now()
  const first = await check(firstPass, config.temporal)
  if (first.isLeft()) {
    return fail(first.value)
  }
  const { violation, stats } = first.value
  if (stats.distinctStates !== undefined && verbosity.hasProgress(verbosityLevel)) {
    console.log(
      chalk.green(backendTag) +
        (stats.exploredTransitions === undefined || stats.depth === undefined
          ? ` Explored ${stats.distinctStates} states.`
          : ` Explored ${stats.distinctStates} states and ${
              stats.exploredTransitions
            } transitions, with a diameter of ${stats.depth - 1}.`)
    )
  }

  const stopping = prev.stoppingObservations.map(i => prev.observations[i])
  const unreached = 'No reachable state satisfies'
  if (stopping.length > 0) {
    if (violation === undefined) {
      return notObservedErr(verbosityLevel, verifying, stopping, unreached, elapsed(startMs))
    }
    let observed = prev.stoppingObservations.filter(i => observationInvariantName(i) === violation.invariant)
    if (!violation.named && violation.trace !== undefined) {
      const parsed = mergeInMany([...prev.observations, ...prev.invariants].map(e => toExpr(prev, e)))
      if (parsed.isLeft()) {
        return cliErr('Argument error', { ...verifying, errors: parsed.value.map(mkErrorMessage(new Map())) })
      }
      const stoppedBy = await apalacheStoppedBy(
        left({ explanation: '', errors: [], traces: [violation.trace] }),
        prev,
        parsed.value.slice(0, prev.observations.length),
        prev.invariants.length > 0 ? parsed.value.slice(prev.observations.length) : undefined,
        verbosityLevel
      )
      if (stoppedBy.isLeft()) {
        return fail(stoppedBy.value)
      }
      observed = stoppedBy.value
    }
    if (observed.length > 0) {
      const names = observed.map(i => prev.observations[i])
      return processObservedResult(violation.trace, names, startMs, verbosityLevel, verifying)
    }
  }

  let result: CLIProcedure<TracingStage>
  if (violation !== undefined && violation.trace === undefined) {
    result = processTlcResult(
      left({ explanation: `found a counterexample: ${violation.kind} violation`, errors: [], isViolation: true }),
      startMs,
      verbosityLevel,
      verifying
    )
  } else {
    const parsedInvariants = mergeInMany(prev.invariants.map(inv => toExpr(prev, inv)))
    result = await processApalacheResult(
      violation === undefined
        ? right(undefined)
        : left({
            explanation: `found a counterexample: ${violation.kind} violation`,
            errors: [],
            traces: violation.trace && [violation.trace],
          }),
      startMs,
      verbosityLevel,
      verifying,
      prev.invariants,
      prev.invariants.length > 0 && parsedInvariants.isRight() ? parsedInvariants.value : undefined,
      prev.resolver.table,
      false
    )
  }
  const withStats = result.map(stage => ({
    ...stage,
    exploredStates: stats.distinctStates,
    exploredTransitions: stats.exploredTransitions,
    diameter: stats.depth === undefined ? undefined : stats.depth - 1,
  }))
  return searchObservationsOnceVerified(prev, verbosityLevel, withStats, backendTag, unreached, async remaining => {
    const round = await check(remaining.map(observationInvariantName))
    if (round.isLeft()) {
      return { kind: 'error', message: round.value }
    }
    const found = round.value.violation
    if (found === undefined) {
      return { kind: 'unreachable' }
    }
    if (!found.named && found.trace !== undefined) {
      const parsed = mergeInMany(prev.observations.map(o => toExpr(prev, o)))
      return parsed.isLeft()
        ? { kind: 'error', message: 'the observations cannot be parsed' }
        : apalacheObservationRound(
            left({ explanation: '', errors: [], traces: [found.trace] }),
            remaining,
            parsed.value,
            prev.resolver.table,
            verbosityLevel
          )
    }
    const index = remaining.find(i => observationInvariantName(i) === found.invariant)
    return index === undefined
      ? { kind: 'error', message: `the checker found a violation (${found.kind}) that is not an observation` }
      : { kind: 'reached', observations: [index] }
  })
}

// --------------------------------------------------------------------------------
// Observations
// --------------------------------------------------------------------------------

/**
 * The invariants that a model checker's first run checks: `q::inv`, when there are
 * invariants, and `not(O)` for each `--observation` O, which stops the run like a
 * violated invariant.
 */
export function firstPassInvariants(prev: CompiledStage): string[] {
  return [...(prev.invariants.length > 0 ? ['q::inv'] : []), ...prev.stoppingObservations.map(observationInvariantName)]
}

/**
 * Search for the observations of `prev` once the first model checker run verified the spec, and report whether each
 * one is reached: a failed search fails `verify`, and an observation that is not reached gives a warning. Nothing is
 * searched for when the first run failed, or when it looked for `--observation` names. Without
 * `--search-observations`, `prev` has no observations, and a hint names the declared ones.
 *
 * @param backendTag the tag of the progress line, e.g. `[TLC]`
 * @param unreached what was not found, e.g. `No reachable state satisfies`, followed by the observations
 * @param runRound checks the invariants `not(O_i)` for the given indices `i`
 * @returns `verified`, with the observations that the search reached as `reached` when it ran
 */
export async function searchObservationsOnceVerified(
  prev: CompiledStage,
  verbosityLevel: number,
  verified: CLIProcedure<TracingStage>,
  backendTag: string,
  unreached: string,
  runRound: (remaining: number[]) => Promise<ObservationRound>
): Promise<CLIProcedure<TracingStage>> {
  if (verified.isLeft() || prev.stoppingObservations.length > 0) {
    return verified
  }
  if (prev.observations.length === 0) {
    const declared = declaredProperties(prev, guessMainModule(prev), 'observation')
    if (declared.length > 0 && verbosity.hasHints(verbosityLevel)) {
      console.log(chalk.gray(`Use --search-observations to search for the observations ${declared.join(', ')}.`))
    }
    return verified
  }
  if (verbosity.hasProgress(verbosityLevel)) {
    console.log(chalk.green(backendTag) + ` Searching for observations: ${prev.observations.join(', ')}`)
  }

  const search = await searchObservations(prev.observations.length, runRound)
  if (search.isLeft()) {
    return cliErr(`observation search failed: ${search.value}`, { ...verified.value, errors: [] })
  }
  const unobserved = prev.observations.filter((_, i) => !search.value[i])
  if (unobserved.length > 0 && verbosity.hasResults(verbosityLevel)) {
    console.log(chalk.yellow('[warning]') + ` ${unreached} ${unobserved.map(o => chalk.yellow(o)).join(', ')}.`)
  }
  maybePrintObservationReachability(verbosityLevel, prev.observations, search.value)
  return right({ ...verified.value, reached: prev.observations.filter((_, i) => search.value[i]) })
}

// --------------------------------------------------------------------------------
// Apalache
// --------------------------------------------------------------------------------

/**
 * Verifies the configuration `config` by model checking it with the Apalache server
 *
 * @param serverEndpoint
 *   a server endpoint
 *
 * @param config
 *   an apalache configuration. See https://github.com/apalache-mc/apalache/blob/main/mod-infra/src/main/scala/at/forsyte/apalache/infra/passes/options.scala#L255
 *
 * @returns right(void) if verification succeeds, or left(err) explaining the failure
 */
async function verifyWithApalache(
  serverEndpoint: ServerEndpoint,
  apalacheVersion: string,
  config: any,
  verbosityLevel: number
): Promise<ApalacheResult<void>> {
  const connectionResult = await connect(serverEndpoint, apalacheVersion, verbosityLevel)
  return connectionResult.asyncChain(conn => conn.check(config))
}

export async function verifyWithApalacheBackend(
  prev: CompiledStage,
  verifying: TracingStage,
  verbosityLevel: number
): Promise<CLIProcedure<TracingStage>> {
  const args = prev.args

  const itfFile: string | undefined = prev.args.outItf
  if (itfFile) {
    if (itfFile.includes(PLACEHOLDERS.test) || itfFile.includes(PLACEHOLDERS.seq)) {
      console.log(
        `${chalk.yellow('[warning]')} the output file contains ${chalk.grey(PLACEHOLDERS.test)} or ${chalk.grey(
          PLACEHOLDERS.seq
        )}, but this has no effect since at most a single trace will be produced.`
      )
    }
  }

  const loadedConfigResult = loadApalacheConfig(prev, args.apalacheConfig)
  if (loadedConfigResult.isLeft()) {
    return left(loadedConfigResult.value)
  }
  const loadedConfig = loadedConfigResult.value

  const verifyingFlat = apalacheInputStage(prev, prev.mainModule)
  if (verifyingFlat.isLeft()) {
    return left(verifyingFlat.value)
  }
  const parsedSpecResult = apalacheSpecJson(verifyingFlat.value)
  if (parsedSpecResult.isLeft()) {
    return cliErr(parsedSpecResult.value.explanation, { ...verifying, errors: parsedSpecResult.value.errors })
  }
  const parsedSpec = parsedSpecResult.value

  const invariantsList = prev.invariants
  const invariantsString = invariantsList.join(' and ')
  const stopping = prev.stoppingObservations.map(i => prev.observations[i])

  // Parse individual invariants into QuintEx for Rust-based violation reporting.
  let invariantExprs: QuintEx[] | undefined
  if (invariantsList.length > 0) {
    const parsed = mergeInMany(invariantsList.map(inv => toExpr(prev, inv)))
    if (parsed.isRight()) {
      invariantExprs = parsed.value
    }
  }

  if (args.inductiveInvariant) {
    if (stopping.length > 0 || args.searchObservations) {
      const flag = stopping.length > 0 ? '--observation' : '--search-observations'
      return cliErr(`${flag} cannot be combined with --inductive-invariant`, { ...verifying, errors: [] })
    }
    const hasOrdinaryInvariant = invariantsList.length > 0
    const nPhases = hasOrdinaryInvariant ? 3 : 2
    const initConfig = createConfig(loadedConfig, parsedSpec, { ...args, maxSteps: 0 }, ['q::inductiveInv'])

    // Checking whether the inductive invariant holds in the initial state(s)
    printInductiveInvariantProgress(verbosityLevel, args, 1, nPhases)

    const startMs = Date.now()
    return verifyWithApalache(args.serverEndpoint, args.apalacheVersion, initConfig, verbosityLevel).then(async res => {
      if (res.isLeft()) {
        return processApalacheResult(res, startMs, verbosityLevel, verifying, [args.inductiveInvariant])
      }

      // Checking whether the inductive invariant is preserved by the step
      printInductiveInvariantProgress(verbosityLevel, args, 2, nPhases)

      const stepConfig = createConfig(
        loadedConfig,
        parsedSpec,
        { ...args, maxSteps: 1 },
        ['q::inductiveInv'],
        'q::inductiveInv'
      )

      return verifyWithApalache(args.serverEndpoint, args.apalacheVersion, stepConfig, verbosityLevel).then(
        async res => {
          if (res.isLeft() || !hasOrdinaryInvariant) {
            return processApalacheResult(res, startMs, verbosityLevel, verifying, [args.inductiveInvariant])
          }

          // Checking whether the inductive invariant implies the ordinary invariant
          printInductiveInvariantProgress(verbosityLevel, args, 3, nPhases, invariantsString)

          const propConfig = createConfig(
            loadedConfig,
            parsedSpec,
            { ...args, maxSteps: 0 },
            ['q::inv'],
            'q::inductiveInv'
          )

          return verifyWithApalache(args.serverEndpoint, args.apalacheVersion, propConfig, verbosityLevel).then(
            async res => {
              return processApalacheResult(
                res,
                startMs,
                verbosityLevel,
                verifying,
                invariantsList,
                invariantExprs,
                prev.resolver.table
              )
            }
          )
        }
      )
    })
  }

  // We need to insert the data from CLI args into their appropriate locations
  // in the Apalache config
  const config = createConfig(loadedConfig, parsedSpec, args, firstPassInvariants(prev))
  const startMs = Date.now()

  const observationParsing = mergeInMany(prev.observations.map(o => toExpr(prev, o)))
  if (observationParsing.isLeft()) {
    return cliErr('Argument error', { ...verifying, errors: observationParsing.value.map(mkErrorMessage(new Map())) })
  }
  const observationExprs = observationParsing.value

  const res = await verifyWithApalache(args.serverEndpoint, args.apalacheVersion, config, verbosityLevel)
  const unreached = `No trace of up to ${args.maxSteps} steps reached`
  if (stopping.length > 0) {
    if (res.isRight()) {
      const result = notObservedErr(verbosityLevel, verifying, stopping, unreached, elapsed(startMs))
      if (verbosity.hasHints(verbosityLevel)) {
        console.log(chalk.gray('You may increase --max-steps.'))
      }
      return result
    }
    const stoppedBy = await apalacheStoppedBy(res, prev, observationExprs, invariantExprs, verbosityLevel)
    if (stoppedBy.isLeft()) {
      return cliErr(stoppedBy.value, { ...verifying, errors: [] })
    }
    if (stoppedBy.value.length > 0) {
      const observed = stoppedBy.value.map(i => prev.observations[i])
      return processObservedResult(res.value.traces?.[0], observed, startMs, verbosityLevel, verifying)
    }
  }

  const result = await processApalacheResult(
    res,
    startMs,
    verbosityLevel,
    verifying,
    invariantsList,
    invariantExprs,
    prev.resolver.table
  )
  return searchObservationsOnceVerified(prev, verbosityLevel, result, '[Apalache]', unreached, async remaining => {
    const observationConfig = createConfig(loadedConfig, parsedSpec, args, remaining.map(observationInvariantName))
    const res = await verifyWithApalache(args.serverEndpoint, args.apalacheVersion, observationConfig, verbosityLevel)
    return apalacheObservationRound(res, remaining, observationExprs, prev.resolver.table, verbosityLevel)
  })
}

/**
 * The stopping observations that an Apalache counterexample to `firstPassInvariants`
 * reaches, by index: none when the counterexample violates an invariant, which
 * takes precedence as in `quint run`.
 */
async function apalacheStoppedBy(
  res: ApalacheResult<void>,
  prev: CompiledStage,
  observationExprs: QuintEx[],
  invariantExprs: QuintEx[] | undefined,
  verbosityLevel: number
): Promise<Either<string, number[]>> {
  const states = res.isLeft() ? res.value.traces?.[0]?.states : undefined
  if (states === undefined || states.length === 0) {
    return right([])
  }
  if (invariantExprs !== undefined) {
    const violated = await findViolatedInvariants(
      states[states.length - 1],
      prev.resolver.table,
      invariantExprs,
      verbosityLevel
    )
    if (violated.isLeft()) {
      return left(violated.value.message)
    }
    if (violated.value.length > 0) {
      return right([])
    }
  }
  const round = await apalacheObservationRound(
    res,
    prev.stoppingObservations,
    observationExprs,
    prev.resolver.table,
    verbosityLevel
  )
  switch (round.kind) {
    case 'error':
      return left(round.message)
    case 'reached':
      return right(round.observations)
    case 'unreachable':
      return right([])
    default:
      return unreachable(round)
  }
}

/**
 * Interpret an Apalache run that checked the invariants `observationInvariantName(i)`
 * for the indices in `remaining`: a counterexample reaches every observation that
 * holds in one of its states.
 */
async function apalacheObservationRound(
  res: ApalacheResult<void>,
  remaining: number[],
  observationExprs: QuintEx[],
  table: LookupTable,
  verbosityLevel: number
): Promise<ObservationRound> {
  if (res.isRight()) {
    return { kind: 'unreachable' }
  }
  const states = res.value.traces?.[0]?.states
  if (states === undefined) {
    return { kind: 'error', message: res.value.explanation }
  }

  const reached = new Set<number>()
  const exprs = remaining.map(i => observationExprs[i])
  for (const state of states) {
    const satisfied = await findSatisfiedObservations(state, table, exprs, verbosityLevel)
    if (satisfied.isLeft()) {
      return { kind: 'error', message: satisfied.value.message }
    }
    satisfied.value.forEach(j => reached.add(remaining[j]))
  }
  return { kind: 'reached', observations: [...reached] }
}
