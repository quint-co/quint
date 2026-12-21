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

export const DEFAULT_MANYAN_VERSION = '0.33.1'
const DEFAULT_WORKERS: number | 'auto' = 'auto'
const APALACHE_MODULES = ['Apalache.tla', 'Variants.tla', 'Option.tla']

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

export async function verify(
  config: TlcConfig,
  apalacheVersion: string,
  runtimeConfig: TlcRuntimeConfig = {},
  verbosityLevel: number = 2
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

  const workers = runtimeConfig.workers ?? DEFAULT_WORKERS
  return runTlaChecker(
    manyanBin.value,
    ['-deadlock', '-workers', String(workers), tlaFile],
    tmpDir,
    config.invariants,
    verbosityLevel,
    'Manyan'
  )
}
