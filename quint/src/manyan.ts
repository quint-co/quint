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

/** The checkers that `--backend` runs through `manyan -backend`, besides Manyan's own check: one name each. */
export const MANYAN_CHECKERS = ['warpspec', 'everystate', 'tlx']

/** The backends that Quint runs itself. They take no version: TLC is the one in Apalache's JAR. */
const QUINT_BACKENDS = ['apalache', 'tlc', 'veil']

/** `NAME[@VERSION]`, the form of `--backend` */
const BACKEND_SPEC = /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:@([A-Za-z0-9][A-Za-z0-9._+-]*))?$/

/** What `--backend NAME[@VERSION]` names. */
export interface Backend {
  name: string
  version?: string
}

/** The Quint options of `quint verify` that `manyan` has no counterpart of, for the checker it runs. */
export interface ManyanOptions {
  backend: string
  /** Whether `--max-steps` was given, as it has a default */
  maxStepsGiven?: boolean
  outItf?: string
  apalacheConfig?: string
  inductiveInvariant?: string
  randomTransitions?: boolean
}

export function parseBackend(spec: string): Either<string, Backend> {
  const match = BACKEND_SPEC.exec(spec)
  const names = [...QUINT_BACKENDS, 'manyan', ...MANYAN_CHECKERS]
  if (match === null || !names.includes(match[1])) {
    return left(`Unknown backend '${spec}'. The backends are: ${names.join(', ')}`)
  }
  const [, name, version] = match
  if (version !== undefined && QUINT_BACKENDS.includes(name)) {
    return left(`--backend ${spec}: ${name} takes no version. Set the version of Apalache with --apalache-version`)
  }
  return right({ name, version })
}

/**
 * The reasons `manyan` cannot check what Quint was asked to: one for each option that it has no counterpart
 * of. An option that is dropped would make a check pass that the user did not ask for. It is the same for
 * every checker that Manyan runs.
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
    ['--max-steps', options.maxStepsGiven === true],
  ]
  const checker = options.backend === 'manyan' ? 'Manyan' : `Manyan's checker ${options.backend}`
  return refused.filter(([, given]) => given).map(([flag]) => `${flag} has no counterpart in ${checker}`)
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
 * The command line of `manyan` that checks `tlaFile`: its own check, or the checker that `manyan -backend` runs.
 * The checkers of `MANYAN_CHECKERS` take no TLC option: Manyan refuses `-deadlock` and `-workers` for them, and they
 * read the `.cfg` beside the module, where `CHECK_DEADLOCK FALSE` stands for `-deadlock`.
 */
export function manyanArgs(
  tlaFile: string,
  workers: number | 'auto' | undefined,
  checker?: string
): Either<string, string[]> {
  if (checker === undefined) {
    return right(['-deadlock', '-workers', String(workers ?? DEFAULT_WORKERS), tlaFile])
  }
  if (workers !== undefined) {
    return left(`"workers" of --tlc-config has no counterpart in Manyan's checker ${checker}`)
  }
  return right(['-backend', checker, tlaFile])
}

export async function verify(
  config: TlcConfig,
  apalacheVersion: string,
  runtimeConfig: TlcRuntimeConfig = {},
  verbosityLevel: number = 2,
  backend: Backend = { name: 'manyan' }
): Promise<TlcResult<void>> {
  const manyanBin = await fetchManyan(backend.name === 'manyan' ? backend.version : undefined)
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
  await copyApalacheModules(jarResult.value, tmpDir)

  const checker =
    backend.name === 'manyan' ? undefined : `${backend.name}${backend.version ? `@${backend.version}` : ''}`
  fs.writeFileSync(
    path.join(tmpDir, `${config.moduleName}.cfg`),
    generateCfg(config) + (checker === undefined ? '' : 'CHECK_DEADLOCK FALSE\n')
  )
  const args = manyanArgs(tlaFile, runtimeConfig.workers, checker)
  if (args.isLeft()) {
    fs.rmSync(tmpDir, { recursive: true, force: true })
    return left(tlcErr(args.value, false))
  }
  return runTlaChecker(manyanBin.value, args.value, tmpDir, config.invariants, verbosityLevel, 'Manyan')
}
