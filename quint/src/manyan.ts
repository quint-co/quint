/* ----------------------------------------------------------------------------------
 * Copyright 2026 Informal Systems
 * Licensed under the Apache License, Version 2.0.
 * See LICENSE in the project root for license information.
 * --------------------------------------------------------------------------------- */

/**
 * Interface to Manyan model checker
 *
 * @module
 */

import { Either, left, right } from '@sweet-monads/either'
import AdmZip from 'adm-zip'
import { Buffer } from 'buffer'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { manyanDistDir } from './config'
import { downloadAndUnpack, installAtomically } from './download'
import { TlcConfig, TlcResult, TlcRuntimeConfig, findApalacheJar, generateCfg, runTlaChecker, tlcErr } from './tlc'

export const DEFAULT_MANYAN_VERSION = '0.40.3'
const DEFAULT_WORKERS: number | 'auto' = 'auto'
const APALACHE_MODULES = ['Apalache.tla', 'Variants.tla', 'Option.tla']

/** The name of a checker that Manyan runs with `-backend`, and optionally its version: `NAME[@VERSION]`. */
const CHECKER_SPEC = /^[A-Za-z0-9][A-Za-z0-9._-]*(@[A-Za-z0-9][A-Za-z0-9._+-]*)?$/

/** A checker that `manyan -backend` runs in place of Manyan's own check, with the options Quint maps for it. */
export interface ManyanChecker {
  /** `NAME[@VERSION]`, as `manyan -backend` takes it */
  backend: string
  /** The bound on the length of a trace, for a checker that has a counterpart of it */
  length?: number
}

/** The Quint options of `quint verify` that `manyan` has no counterpart of, for the checker it runs. */
export interface ManyanOptions {
  manyanBackend?: string
  maxSteps: number
  /** Whether `--max-steps` was given, as it has a default */
  maxStepsGiven?: boolean
  outItf?: string
  apalacheConfig?: string
  observation?: string[]
  searchObservations?: boolean
  inductiveInvariant?: string
  randomTransitions?: boolean
}

const checkerName = (backend: string): string => backend.split('@')[0]

/**
 * The reasons `manyan` cannot check what Quint was asked to: one for each option that it has no counterpart
 * of. An option that is dropped would make a check pass that the user did not ask for.
 *
 * TODO: map `--max-steps` to `-length` for the checkers that take TLC's command line, and `--out-itf` to the ITF of
 * `-backend`, when the Manyan changes that add them are released (tracked in soasme/manyan#2155).
 */
export function manyanRefusals(options: ManyanOptions): string[] {
  const refused: [string, boolean][] = [
    ['--inductive-invariant', options.inductiveInvariant !== undefined],
    ['--random-transitions', options.randomTransitions === true],
    ['--out-itf', options.outItf !== undefined],
    ['--apalache-config', options.apalacheConfig !== undefined],
    [
      '--max-steps',
      options.maxStepsGiven === true &&
        (options.manyanBackend === undefined || checkerName(options.manyanBackend) !== 'apalache'),
    ],
  ]
  const backend = options.manyanBackend
  const isApalache = backend !== undefined && checkerName(backend) === 'apalache'
  // Quint finds an observation from the line `Invariant X is violated`, which Apalache does not print
  refused.push(
    ['--observation', isApalache && (options.observation?.length ?? 0) > 0],
    ['--search-observations', isApalache && options.searchObservations === true]
  )
  const checker = backend === undefined ? 'Manyan' : `Manyan's checker ${backend}`
  const reasons = refused.filter(([, given]) => given).map(([flag]) => `${flag} has no counterpart in ${checker}`)
  if (backend !== undefined && !CHECKER_SPEC.test(backend)) {
    reasons.push(`--manyan-backend takes NAME or NAME@VERSION, found: ${backend}`)
  }
  return reasons
}

export function manyanReleaseTarget(
  platform: string,
  arch: string,
  version: string = DEFAULT_MANYAN_VERSION
): Either<string, { dirName: string; ext: '.tar.gz' | '.zip'; binaryName: string }> {
  const osName = platform === 'darwin' ? 'macos' : platform === 'win32' ? 'windows' : platform
  const cpu = arch === 'x64' ? 'x86_64' : arch
  if (!['macos-arm64', 'macos-x86_64', 'linux-arm64', 'linux-x86_64', 'windows-x86_64'].includes(`${osName}-${cpu}`)) {
    return left(`Unsupported platform for Manyan: ${platform} ${arch}`)
  }
  const isWin = platform === 'win32'
  return right({
    dirName: `manyan-${version}-${osName}-${cpu}`,
    ext: isWin ? '.zip' : '.tar.gz',
    binaryName: isWin ? 'manyan.exe' : 'manyan',
  })
}

export async function fetchManyan(version: string = DEFAULT_MANYAN_VERSION): Promise<Either<string, string>> {
  const target = manyanReleaseTarget(process.platform, process.arch, version)
  if (target.isLeft()) {
    return left(target.value)
  }
  const { dirName, ext, binaryName } = target.value
  const distDir = manyanDistDir(version)
  const binary = path.join(distDir, dirName, binaryName)
  if (fs.existsSync(binary)) {
    return right(binary)
  }
  const url = `https://github.com/soasme/manyan/releases/download/v${version}/${dirName}${ext}`
  process.stdout.write(`Downloading Manyan ${version}...`)
  const res =
    ext === '.zip'
      ? await installAtomically(path.join(distDir, dirName), async tmpDir => {
          try {
            const r = await fetch(url)
            if (!r.ok) return left(`Error fetching ${url}: HTTP ${r.status}`)
            new AdmZip(Buffer.from(await r.arrayBuffer())).extractAllTo(tmpDir, true)
            return right(path.join(tmpDir, dirName))
          } catch (error) {
            return left(`Error fetching ${url}: ${error}`)
          }
        })
      : await downloadAndUnpack(url, distDir, dirName)
  process.stdout.write(res.isRight() ? ' done.\n' : ' failed.\n')
  return res.map(() => binary)
}

export async function copyApalacheModules(jarPath: string, targetDir: string): Promise<void> {
  const cacheDir = path.join(path.dirname(jarPath), 'manyan-modules')
  if (!fs.existsSync(cacheDir)) {
    await installAtomically(cacheDir, async tmpDir => {
      const out = path.join(tmpDir, 'manyan-modules')
      fs.mkdirSync(out)
      const zip = new AdmZip(jarPath)
      for (const mod of APALACHE_MODULES) {
        const entry = zip.getEntry(`tla2sany/StandardModules/${mod}`)
        if (entry) {
          fs.writeFileSync(path.join(out, mod), entry.getData())
        }
      }
      return right(out)
    })
  }
  for (const mod of APALACHE_MODULES) {
    const cached = path.join(cacheDir, mod)
    if (fs.existsSync(cached)) {
      fs.copyFileSync(cached, path.join(targetDir, mod))
    }
  }
}

/**
 * The command line of `manyan` that checks `tlaFile`: its own check, or the checker that `manyan -backend` runs,
 * which takes the options that Manyan documents for it. Manyan refuses the option a checker cannot take.
 */
export function manyanArgs(
  tlaFile: string,
  outDir: string,
  workers: number | 'auto' | undefined,
  checker?: ManyanChecker
): Either<string, string[]> {
  if (checker === undefined) {
    return right(['-deadlock', '-workers', String(workers ?? DEFAULT_WORKERS), tlaFile])
  }
  if (checkerName(checker.backend) !== 'apalache') {
    return right(['-backend', checker.backend, '-deadlock', '-workers', String(workers ?? DEFAULT_WORKERS), tlaFile])
  }
  if (workers !== undefined) {
    return left(`"workers" of --tlc-config has no counterpart in Manyan's checker ${checker.backend}`)
  }
  // Apalache writes its output, its counterexample among it, to the directory that Quint runs in, unless it is told
  // where: `--` gives it the option. It is kept beside `tmpDir`, which Quint deletes, for the files the output names.
  const length = checker.length === undefined ? [] : ['-length', String(checker.length)]
  // Apalache checks for a deadlock, as Quint's own Apalache backend does, so `-deadlock` is not given
  return right(['-backend', checker.backend, ...length, '--', `--out-dir=${outDir}`, tlaFile])
}

export async function verify(
  config: TlcConfig,
  apalacheVersion: string,
  runtimeConfig: TlcRuntimeConfig = {},
  verbosityLevel: number = 2,
  checker?: ManyanChecker
): Promise<TlcResult<void>> {
  const manyanBin = await fetchManyan()
  if (manyanBin.isLeft()) {
    return left(tlcErr(manyanBin.value, false))
  }
  const jarResult = findApalacheJar(apalacheVersion)
  if (jarResult.isLeft()) {
    return left(tlcErr(jarResult.value, false))
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quint-manyan-'))
  const tlaFile = path.join(tmpDir, `${config.moduleName}.tla`)
  fs.writeFileSync(tlaFile, config.tlaCode)
  fs.writeFileSync(path.join(tmpDir, `${config.moduleName}.cfg`), generateCfg(config))
  await copyApalacheModules(jarResult.value, tmpDir)

  const args = manyanArgs(tlaFile, `${tmpDir}-apalache-out`, runtimeConfig.workers, checker)
  if (args.isLeft()) {
    fs.rmSync(tmpDir, { recursive: true, force: true })
    return left(tlcErr(args.value, false))
  }
  return runTlaChecker(manyanBin.value, args.value, tmpDir, config.invariants, verbosityLevel, 'Manyan')
}
