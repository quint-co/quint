/* ----------------------------------------------------------------------------------
 * Copyright 2025 Informal Systems
 * Licensed under the Apache License, Version 2.0.
 * See LICENSE in the project root for license information.
 * --------------------------------------------------------------------------------- */

/**
 * Interface to TLC model checker
 *
 * @author Yassine Boukhari, 2025
 *
 * @module
 */

import { Either, left, right } from '@sweet-monads/either'
import { spawn } from 'child_process'
import fs, { readFileSync } from 'fs'
import path from 'path'
import os from 'os'
import { apalacheDistDir } from './config'
import { ErrorMessage } from './ErrorMessage'

// Default JVM configuration for TLC
const JVM_MAX_HEAP = '-Xmx8G'
const JVM_STACK_SIZE = '-Xss515m'
const DEFAULT_WORKERS: number | 'auto' = 'auto'

// Verbosity level at which to show TLC's raw output
const TLC_OUTPUT_VERBOSITY = 3

export interface TlcRuntimeConfig {
  maxHeap?: string
  stackSize?: string
  workers?: number | 'auto'
}

export function loadTlcConfig(configPath: string | undefined): TlcRuntimeConfig {
  if (!configPath) {
    return {}
  }
  try {
    return JSON.parse(readFileSync(configPath, 'utf-8'))
  } catch (err: any) {
    console.warn(`Warning: failed to read TLC config: ${err.message}, using defaults`)
    return {}
  }
}

// TLC exit codes (from tlc2.tool.EC)
// See: https://github.com/tlaplus/tlaplus/blob/master/tlatools/org.lamport.tlatools/src/tlc2/tool/EC.java
const TLC_EXIT_SUCCESS = 0
const TLC_EXIT_VIOLATION_MIN = 10 // ExitStatus.VIOLATION_ASSUMPTION
const TLC_EXIT_VIOLATION_MAX = 14 // ExitStatus.VIOLATION_ASSERT

function isViolationExitCode(code: number): boolean {
  return code >= TLC_EXIT_VIOLATION_MIN && code <= TLC_EXIT_VIOLATION_MAX
}

export interface TlcConfig {
  tlaCode: string
  moduleName: string
  /** Quint names of the invariants to check, e.g. `q::inv` */
  invariants: string[]
  hasTemporal: boolean
}

export type TlcError = {
  explanation: string
  errors: ErrorMessage[]
  isViolation: boolean
  /** Quint name of the violated invariant, when TLC reported one */
  violatedInvariant?: string
}

export type TlcResult<T> = Either<TlcError, T>

// Apalache's TLA+ output spells a Quint name `q::inv` as `q_inv`
function tlaName(quintName: string): string {
  return quintName.replace('::', '_')
}

export function generateCfg(config: TlcConfig): string {
  let cfg = `INIT q_init\nNEXT q_step\n`

  for (const invariant of config.invariants) {
    cfg += `INVARIANT ${tlaName(invariant)}\n`
  }
  if (config.hasTemporal) {
    cfg += `PROPERTY q_temporalProps\n`
  }
  return cfg
}

export function findApalacheJar(apalacheVersion: string): Either<string, string> {
  const jarPath = path.join(apalacheDistDir(apalacheVersion), 'apalache', 'lib', 'apalache.jar')
  if (fs.existsSync(jarPath)) {
    return right(jarPath)
  }
  return left(`Apalache JAR not found at ${jarPath}. Run 'quint verify' with Apalache backend first to download it.`)
}

export function tlcErr(explanation: string, isViolation: boolean, violatedInvariant?: string): TlcError {
  return { explanation, errors: [], isViolation, violatedInvariant }
}

/**
 * The Quint name of the invariant that TLC reports as violated in its output, if
 * it is one of `invariants`.
 */
export function findViolatedInvariant(tlcOutput: string, invariants: string[]): string | undefined {
  const match = tlcOutput.match(/Invariant (\S+) is violated/)
  return match ? invariants.find(inv => tlaName(inv) === match[1]) : undefined
}

export function runTlaChecker(
  cmd: string,
  args: string[],
  tmpDir: string,
  invariants: string[],
  verbosityLevel: number,
  label: string
): Promise<TlcResult<void>> {
  return new Promise(resolve => {
    const proc = spawn(cmd, args)

    let stdout = ''
    proc.stdout.on('data', data => {
      stdout += data.toString()
      if (verbosityLevel >= TLC_OUTPUT_VERBOSITY) {
        process.stdout.write(data.toString())
      }
    })

    proc.stderr.on('data', data => {
      if (verbosityLevel >= TLC_OUTPUT_VERBOSITY) {
        process.stderr.write(data.toString())
      }
    })

    proc.on('close', code => {
      fs.rmSync(tmpDir, { recursive: true, force: true })

      if (code === TLC_EXIT_SUCCESS) {
        resolve(right(undefined))
      } else if (code !== null && isViolationExitCode(code)) {
        resolve(left(tlcErr('found a counterexample', true, findViolatedInvariant(stdout, invariants))))
      } else {
        resolve(left(tlcErr(`${label} error (see output above)`, false)))
      }
    })

    proc.on('error', err => {
      fs.rmSync(tmpDir, { recursive: true, force: true })
      resolve(left(tlcErr(`Failed to spawn ${label}: ${err.message}`, false)))
    })
  })
}

export async function verify(
  config: TlcConfig,
  apalacheVersion: string,
  runtimeConfig: TlcRuntimeConfig = {},
  verbosityLevel: number = 2
): Promise<TlcResult<void>> {
  const jarResult = findApalacheJar(apalacheVersion)
  if (jarResult.isLeft()) {
    return left(tlcErr(jarResult.value, false))
  }
  const jarPath = jarResult.value

  const maxHeap = runtimeConfig.maxHeap ?? JVM_MAX_HEAP
  const stackSize = runtimeConfig.stackSize ?? JVM_STACK_SIZE
  const workers = runtimeConfig.workers ?? DEFAULT_WORKERS

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quint-tlc-'))
  const tlaFile = path.join(tmpDir, `${config.moduleName}.tla`)
  const cfgFile = path.join(tmpDir, `${config.moduleName}.cfg`)

  fs.writeFileSync(tlaFile, config.tlaCode)
  fs.writeFileSync(cfgFile, generateCfg(config))

  return runTlaChecker(
    'java',
    [
      maxHeap,
      stackSize,
      `-Djava.io.tmpdir=${tmpDir}`,
      '-cp',
      jarPath,
      'tlc2.TLC',
      '-deadlock',
      '-workers',
      String(workers),
      '-metadir',
      tmpDir,
      tlaFile,
    ],
    tmpDir,
    config.invariants,
    verbosityLevel,
    'TLC'
  )
}
