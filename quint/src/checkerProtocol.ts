/* ----------------------------------------------------------------------------------
 * Copyright 2026 Informal Systems
 * Licensed under the Apache License, Version 2.0.
 * See LICENSE in the project root for license information.
 * --------------------------------------------------------------------------------- */

/**
 * Client of the TLA+ checker standard, which drives any conforming model checker.
 *
 * A checker is described by a manifest, `tla-checker.toml`, and installed in a
 * folder that holds the manifest and the command it names. A run writes TLA+
 * modules, a TLC configuration and `request.json` into a job folder, runs the
 * command on it, and reads `result.json` and the ITF traces the checker wrote there.
 *
 * @module
 */

import { Either, left, right } from '@sweet-monads/either'
import { Buffer } from 'buffer'
import { spawn } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { parse as parseToml } from 'smol-toml'
import { checkersDir } from './config'
import { downloadAndUnpack, installAtomically } from './download'
import { QuintType, Row, RowField } from './ir/quintTypes'
import { ItfTrace, ItfValue } from './itf'

export const MANIFEST_FILE = 'tla-checker.toml'
const PROTOCOL = '0.1'

/** Whether `protocol` has the major version of `PROTOCOL`, within which versions are compatible */
function isSupportedProtocol(protocol: unknown): boolean {
  return typeof protocol === 'string' && protocol.split('.')[0] === PROTOCOL.split('.')[0]
}

/** The part of a checker's manifest that the client reads */
export interface CheckerManifest {
  protocol: string
  name: string
  /** Names the install folder, so it is a single path segment */
  version: string
  /** The argv of the checker; a relative first element is resolved against the install folder */
  command: string[]
  capabilities: string[]
  /** Capabilities that the checker supports without confidence in its results yet */
  experimentalCapabilities?: string[]
  /** The options of the checker's own that a run may set, by name */
  options?: { [name: string]: { type: 'boolean' | 'integer' | 'number' | 'string'; choices?: string[] } }
  /** One `.tar.gz` archive per platform, keyed as `platformKey` names platforms */
  install?: { [platform: string]: { url: string; sha256: string; strip?: number } }
  /** What the checker needs on the machine and its archive does not bring, each as text for a person */
  requirements?: string[]
  /** The input formats that the checker reads besides TLA+, by the name that the owner of each format chose */
  inputFormats?: string[]
}

/** An installed checker: its install folder, and the manifest read from it */
export interface Checker {
  dir: string
  manifest: CheckerManifest
}

/**
 * How a missing checker may be installed: without asking when `install` is set,
 * else after `ask` confirms, and not at all when there is no terminal to ask on.
 */
export interface InstallConsent {
  install: boolean
  ask?: (question: string) => Promise<boolean>
}

/** What a run checks, with every name spelled as the input of the run spells it */
export interface CheckerConfig {
  init: string
  step: string
  invariants: string[]
  temporal?: string
}

/** The input of a run */
export interface CheckerJob extends CheckerConfig {
  /** The root module first, then every non-standard module it depends on; `name` has no `.tla` */
  modules: { name: string; text: string }[]
  /** The model in a format of the manifest's `inputFormats`, sent in place of `modules`, which is then empty */
  input?: { module: string; format: string; file: string; text: string }
  /** Values for options that the manifest declares, as `checkerOptions` reads them */
  options: CheckerOptions
}

export type CheckerOptions = { [name: string]: boolean | number | string }

export interface CheckerViolation {
  kind: string
  /** The violated property as the TLC configuration names it; a deadlock has none */
  name?: string
  trace?: ItfTrace
}

/** The numbers a checker may give about its search; `depth` counts the states of a behavior, not its steps */
export interface CheckerStats {
  distinctStates?: number
  exploredTransitions?: number
  depth?: number
}

/** What a run found; `warnings` are the checker's doubts about its own verdict, for the user to read */
export type CheckerOutcome = { warnings: string[] } & (
  | { status: 'ok'; search: 'exhaustive' | 'proof' | 'bounded' | 'sampled'; stats: CheckerStats }
  | { status: 'violation'; violations: CheckerViolation[] }
  /** The checker stopped without a verdict */
  | { status: 'unknown'; reason: string; message?: string; stats: CheckerStats }
)

/**
 * The URL of the manifest that `backend` names: `backend` itself when it is the URL of a
 * TOML file, else the manifest at the root of the repository `backend`, at the tag
 * `version` or on the default branch. Only GitHub and GitLab have a known address for it.
 */
export function manifestUrl(backend: string, version: string | undefined): Either<string, string> {
  const url = new URL(backend)
  if (url.pathname.endsWith('.toml')) {
    return version === undefined
      ? right(backend)
      : left(`--backend-version needs the URL of a repository, and ${backend} is the URL of a manifest`)
  }
  const repository = repositoryPath(url)
  const ref = version ?? 'HEAD'
  switch (url.hostname) {
    case 'github.com':
      return right(`https://raw.githubusercontent.com${repository}/${ref}/${MANIFEST_FILE}`)
    case 'gitlab.com':
      return right(`https://gitlab.com${repository}/-/raw/${ref}/${MANIFEST_FILE}`)
    default:
      return left(
        `${backend} is not a repository on github.com or gitlab.com: give the URL of its manifest ${MANIFEST_FILE}`
      )
  }
}

function repositoryPath(url: URL): string {
  return url.pathname.replace(/\/+$/, '').replace(/\.git$/, '')
}

/**
 * Find the checker that `backend` names, a repository URL, a manifest URL or a local
 * install folder, and install it from its manifest when it is missing and `consent` allows.
 *
 * @returns the installed checker, or an error that names the install folder, the
 * manifest file and the command expected there, so that it can be installed by hand
 */
export async function resolveChecker(
  backend: string,
  version: string | undefined,
  consent: InstallConsent
): Promise<Either<string, Checker>> {
  if (!/^https?:\/\//.test(backend)) {
    if (version !== undefined) {
      return left(`--backend-version needs the URL of a repository, and ${backend} is not a URL`)
    }
    return installedChecker(path.resolve(backend)).mapLeft(reason =>
      missingChecker(path.resolve(backend), undefined, reason)
    )
  }

  const source = manifestUrl(backend, version)
  if (source.isLeft()) {
    return left(source.value)
  }
  const url = new URL(backend)
  const versionsDir = path.join(
    checkersDir(),
    url.hostname,
    url.pathname.endsWith('.toml') ? path.dirname(url.pathname) : repositoryPath(url)
  )
  // The install folder is named by the version in the manifest, so an installed checker is only found by its folder
  const notFetched = (reason: string): Either<string, Checker> => {
    const installed = fs.existsSync(versionsDir)
      ? fs
          .readdirSync(versionsDir)
          .map(version => path.join(versionsDir, version))
          .filter(dir => installedChecker(dir).isRight())
      : []
    return left(
      `Error fetching the checker manifest ${source.value}: ${reason}.\n` +
        (installed.length > 0
          ? `The checker is installed in ${installed.join(', ')}.\n`
          : `No version is installed in ${versionsDir}.\n`) +
        `--backend ${path.join(versionsDir, '<version>')} runs an installed version without the network.`
    )
  }
  let text: string
  try {
    const res = await fetch(source.value)
    if (!res.ok) {
      return notFetched(`HTTP ${res.status}`)
    }
    text = await res.text()
  } catch (error) {
    return notFetched(`${error}`)
  }
  const fetched = parseManifest(text)
  if (fetched.isLeft()) {
    return left(`Invalid checker manifest ${source.value}: ${fetched.value}`)
  }
  const manifest = fetched.value

  const dir = path.join(versionsDir, manifest.version)
  const installed = installedChecker(dir)
  if (installed.isRight()) {
    // An installed version never changes, so a repository cannot swap what a person agreed to install
    return fs.readFileSync(path.join(dir, MANIFEST_FILE), 'utf8') === text
      ? installed
      : left(
          `The manifest ${source.value} differs from the manifest of the installed checker ` +
            `${manifest.name} ${manifest.version} in ${dir}.\n` +
            'A published version must not change. Remove that folder to install what the manifest names today.'
        )
  }

  const platform = platformKey(process.platform, process.arch)
  const archive = manifest.install?.[platform] ?? manifest.install?.any
  if (typeof archive?.url !== 'string' || typeof archive?.sha256 !== 'string') {
    return left(missingChecker(dir, manifest, `its manifest has no archive with a sha256 for ${platform}`))
  }
  if (!/\.(tar\.gz|tgz)$/.test(archive.url)) {
    return left(missingChecker(dir, manifest, `quint cannot unpack ${archive.url}, which is not a .tar.gz archive`))
  }
  if (!consent.install) {
    if (consent.ask === undefined) {
      return left(
        missingChecker(
          dir,
          manifest,
          `there is no terminal to ask whether to install it from ${archive.url}`,
          'Install it there by hand, or pass --install-backend for quint to install it from an archive of its manifest.'
        )
      )
    }
    const agreed = await consent.ask(
      `The checker ${manifest.name} ${manifest.version} is not installed. Installing it downloads\n` +
        `  ${archive.url}\n` +
        `  (sha256 ${archive.sha256})\n` +
        `and unpacks it into ${dir}, for quint to run.\n` +
        (manifest.requirements?.length ? `It needs ${manifest.requirements.join(', ')}.\n` : '') +
        'Install it? (y/N) '
    )
    if (!agreed) {
      return left(missingChecker(dir, manifest, 'its installation was declined'))
    }
  }
  // The archive is unpacked beside the install folder, which appears whole, with its manifest
  const installing = await installAtomically(dir, async tmpDir => {
    const unpacked = await downloadAndUnpack(
      archive.url,
      path.join(tmpDir, 'checker'),
      '.',
      archive.sha256,
      archive.strip
    )
    unpacked.map(unpackedDir => fs.writeFileSync(path.join(unpackedDir, MANIFEST_FILE), text))
    return unpacked
  })
  return installing.chain(() => installedChecker(dir)).mapLeft(reason => missingChecker(dir, manifest, reason))
}

/** The checker installed in `dir`, or why there is none */
function installedChecker(dir: string): Either<string, Checker> {
  const manifestPath = path.join(dir, MANIFEST_FILE)
  if (!fs.existsSync(manifestPath)) {
    return left(`${manifestPath} does not exist`)
  }
  return parseManifest(fs.readFileSync(manifestPath, 'utf8'))
    .mapLeft(reason => `${manifestPath} is invalid: ${reason}`)
    .chain(manifest => {
      const checker = { dir, manifest }
      return fs.existsSync(commandPath(checker)) ? right(checker) : left(`${commandPath(checker)} does not exist`)
    })
}

function parseManifest(text: string): Either<string, CheckerManifest> {
  let manifest: any
  try {
    manifest = parseToml(text)
  } catch (error) {
    return left(`${error}`)
  }
  const isStrings = (value: any) => Array.isArray(value) && value.every(s => typeof s === 'string')
  if (!isSupportedProtocol(manifest?.protocol)) {
    return left(`unsupported protocol ${manifest?.protocol}, this quint speaks ${PROTOCOL}`)
  }
  // The version names a folder, so it must not be able to name another one
  for (const field of ['name', 'version']) {
    if (typeof manifest[field] !== 'string' || !/^[A-Za-z0-9][\w.+-]*$/.test(manifest[field])) {
      return left(`${field} is not a string of letters, digits and . _ + - that starts with a letter or a digit`)
    }
  }
  if (!isStrings(manifest.command) || manifest.command.length === 0) {
    return left('command is not a non-empty array of strings')
  }
  if (!isStrings(manifest.capabilities)) {
    return left('capabilities is not an array of strings')
  }
  if (manifest.experimentalCapabilities !== undefined && !isStrings(manifest.experimentalCapabilities)) {
    return left('experimentalCapabilities is not an array of strings')
  }
  const badOption = Object.entries(manifest.options ?? {}).find(
    ([_, option]: [string, any]) => !['boolean', 'integer', 'number', 'string'].includes(option?.type)
  )
  if (badOption !== undefined) {
    return left(`the option ${badOption[0]} has no type among boolean, integer, number and string`)
  }
  for (const field of ['requirements', 'inputFormats']) {
    if (manifest[field] !== undefined && !isStrings(manifest[field])) {
      return left(`${field} is not an array of strings`)
    }
  }
  return right(manifest)
}

function commandPath(checker: Checker): string {
  return path.resolve(checker.dir, checker.manifest.command[0])
}

/**
 * The error for a checker that is not installed in `dir`. `manifest` is the manifest
 * that was fetched for the checker, which a local folder does not have.
 */
function missingChecker(
  dir: string,
  manifest: CheckerManifest | undefined,
  reason: string,
  hint: string = 'Install it there by hand.'
): string {
  const expected = `It is expected in the folder ${dir}, which holds its manifest ${MANIFEST_FILE} and`
  return manifest === undefined
    ? `The checker is not installed: ${reason}.\n${expected} the command that the manifest names.`
    : `The checker ${manifest.name} ${manifest.version} is not installed: ${reason}.\n` +
        `${expected} the command ${commandPath({ dir, manifest })}.\n` +
        hint
}

/** The name of a platform in the `install` section of a manifest, e.g. `linux-x86_64` or `macos-arm64` */
export function platformKey(platform: string, arch: string): string {
  const system = platform === 'darwin' ? 'macos' : platform === 'win32' ? 'windows' : platform
  return `${system}-${arch === 'x64' ? 'x86_64' : arch}`
}

/** The capabilities that a checker needs to check `config` */
function neededCapabilities(config: CheckerConfig): string[] {
  return [
    ...(config.invariants.length > 0 ? ['invariant'] : []),
    ...(config.temporal !== undefined ? ['temporal'] : []),
  ]
}

/** The capabilities that checking `config` needs and that `manifest` lists only as experimental */
export function experimentalCapabilities(manifest: CheckerManifest, config: CheckerConfig): string[] {
  return neededCapabilities(config).filter(capability => manifest.experimentalCapabilities?.includes(capability))
}

/** The reason `manifest` cannot check `config`, if it lacks a capability that the check needs */
export function unsupportedCheck(manifest: CheckerManifest, config: CheckerConfig): string | undefined {
  const missing = neededCapabilities(config).filter(
    capability =>
      !manifest.capabilities.includes(capability) && !manifest.experimentalCapabilities?.includes(capability)
  )
  return missing.length === 0
    ? undefined
    : `The checker ${manifest.name} ${manifest.version} cannot run this check: ` +
        `its manifest does not list the ${missing.length > 1 ? 'capabilities' : 'capability'} ${missing.join(', ')}`
}

/**
 * The values that `assignments`, each written `name=value`, give to options of `manifest`,
 * or the first assignment that names no option of the manifest or has no value of the option's type.
 */
export function checkerOptions(manifest: CheckerManifest, assignments: string[]): Either<string, CheckerOptions> {
  const options: CheckerOptions = {}
  for (const assignment of assignments) {
    const [name, text] = assignment.split(/=(.*)/s)
    const option = manifest.options?.[name]
    const type = option?.type
    const value =
      type === 'string' && (option?.choices?.includes(text) ?? true)
        ? text
        : (type === 'integer' && /^-?\d+$/.test(text ?? '')) ||
          (type === 'number' && /^-?\d+(\.\d+)?$/.test(text ?? ''))
        ? Number(text)
        : type === 'boolean' && (text === 'true' || text === 'false')
        ? text === 'true'
        : undefined
    if (value === undefined) {
      const declared = Object.entries(manifest.options ?? {}).map(
        ([name, option]) => `${name} (${option.choices?.join(' | ') ?? option.type})`
      )
      return left(
        `--backend-option ${assignment} is not <name>=<value> for an option of ${manifest.name} ${manifest.version}, ` +
          (declared.length > 0 ? `whose options are ${declared.join(', ')}` : 'which has no options')
      )
    }
    options[name] = value
  }
  return right(options)
}

/**
 * Run `checker` on `job` in a new job folder, which is removed afterwards.
 *
 * The checker's output is forwarded at verbosity 3 and above. When this process is asked to stop,
 * the checker gets SIGTERM, to write what it found so far, and is killed 5 seconds later.
 *
 * @returns what the checker found, or an error when the checker lacks a capability
 * (it is then not run), reports an error, or leaves no valid `result.json`
 */
export async function runChecker(
  checker: Checker,
  job: CheckerJob,
  verbosityLevel: number
): Promise<Either<string, CheckerOutcome>> {
  const unsupported = unsupportedCheck(checker.manifest, job)
  if (unsupported !== undefined) {
    return left(unsupported)
  }

  const jobDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quint-checker-'))
  try {
    const root = job.input?.module ?? job.modules[0].name
    if (job.input !== undefined) {
      fs.writeFileSync(path.join(jobDir, job.input.file), job.input.text)
    }
    job.modules.forEach(module => fs.writeFileSync(path.join(jobDir, `${module.name}.tla`), module.text))
    fs.writeFileSync(
      path.join(jobDir, `${root}.cfg`),
      [
        `INIT ${job.init}`,
        `NEXT ${job.step}`,
        ...job.invariants.map(invariant => `INVARIANT ${invariant}`),
        ...(job.temporal !== undefined ? [`PROPERTY ${job.temporal}`] : []),
      ].join('\n') + '\n'
    )
    fs.writeFileSync(
      path.join(jobDir, 'request.json'),
      JSON.stringify({
        protocol: PROTOCOL,
        module: root,
        config: `${root}.cfg`,
        input: job.input && { format: job.input.format, file: job.input.file },
        checkDeadlock: false,
        workers: 'auto',
        maxTraces: 1,
        requires: neededCapabilities(job),
        options: job.options,
      })
    )

    const output = await new Promise<string>(resolve => {
      const proc = spawn(commandPath(checker), [...checker.manifest.command.slice(1), 'check', jobDir], {
        cwd: jobDir,
        stdio: ['ignore', 'pipe', 'pipe'],
        // In a process group of its own, so that every process the checker started can be stopped with it
        detached: process.platform !== 'win32',
      })
      const signal = (name: NodeJS.Signals) => {
        try {
          proc.pid !== undefined && process.kill(process.platform === 'win32' ? proc.pid : -proc.pid, name)
        } catch {
          // The checker has already exited
        }
      }
      let kill: NodeJS.Timeout | undefined
      const stop = () => {
        signal('SIGTERM')
        kill ??= setTimeout(() => signal('SIGKILL'), 5000)
      }
      process.on('SIGINT', stop)
      process.on('SIGTERM', stop)
      let tail = ''
      const collect = (forward: NodeJS.WriteStream) => (data: Buffer) => {
        tail = (tail + data.toString()).slice(-4000)
        if (verbosityLevel >= 3) {
          forward.write(data)
        }
      }
      proc.stdout.on('data', collect(process.stdout))
      proc.stderr.on('data', collect(process.stderr))
      proc.on('error', error =>
        resolve(
          `${error}` +
            (checker.manifest.requirements?.length ? `\nIt needs ${checker.manifest.requirements.join(', ')}.` : '')
        )
      )
      proc.on('close', () => {
        clearTimeout(kill)
        process.off('SIGINT', stop)
        process.off('SIGTERM', stop)
        resolve(tail)
      })
    })

    const name = `${checker.manifest.name} ${checker.manifest.version}`
    try {
      return readResult(jobDir, checker).mapLeft(error => `The checker ${name} reported ${error}`)
    } catch (error) {
      return left(
        `The checker ${name} failed: it left no valid result.json (${error}).\nThe end of its output:\n${output}`
      )
    }
  } finally {
    fs.rmSync(jobDir, { recursive: true, force: true })
  }
}

/**
 * Read the result that `checker` wrote in `jobDir`, with the traces it names.
 *
 * @returns the outcome, or the error that the checker reports
 * @throws when the result, or a trace it names, is missing or is not what the standard describes
 */
function readResult(jobDir: string, checker: Checker): Either<string, CheckerOutcome> {
  const result = JSON.parse(fs.readFileSync(path.join(jobDir, 'result.json'), 'utf8'))
  if (!isSupportedProtocol(result?.protocol)) {
    throw new Error(`unsupported protocol ${result?.protocol}`)
  }
  if (typeof result.checker?.name !== 'string' || typeof result.checker?.version !== 'string') {
    throw new Error('a result without the name and the version of its checker')
  }
  const { name, version } = checker.manifest
  const warnings = [
    ...(result.checker.name === name && result.checker.version === version
      ? []
      : [
          `the result comes from ${result.checker.name} ${result.checker.version}, ` +
            `and the manifest in ${checker.dir} names ${name} ${version}`,
        ]),
    ...(Array.isArray(result.warnings) ? result.warnings.map(String) : []),
  ]
  switch (result.status) {
    case 'ok':
      return right({
        status: 'ok',
        // A search that this client does not know is read as the weakest one
        search: ['exhaustive', 'proof', 'bounded'].includes(result.search) ? result.search : 'sampled',
        stats: result.stats ?? {},
        warnings,
      })
    case 'unknown':
      if (typeof result.reason !== 'string') {
        throw new Error('an unknown verdict without a reason')
      }
      return right({
        status: 'unknown',
        reason: result.reason,
        message: result.message,
        stats: result.stats ?? {},
        warnings,
      })
    case 'violation': {
      if (!Array.isArray(result.violations) || result.violations.length === 0) {
        throw new Error('a violation without violations')
      }
      const violations = result.violations.map((violation: any): CheckerViolation => {
        if (typeof violation?.kind !== 'string') {
          throw new Error('a violation without a kind')
        }
        const trace =
          violation.trace === undefined
            ? undefined
            : JSON.parse(fs.readFileSync(path.join(jobDir, violation.trace), 'utf8'))
        if (trace !== undefined && !Array.isArray(trace?.states)) {
          throw new Error(`the trace ${violation.trace} has no states`)
        }
        return { kind: violation.kind, name: violation.name, trace }
      })
      return right({ status: 'violation', violations, warnings })
    }
    case 'error': {
      if (typeof result.error?.message !== 'string') {
        throw new Error('an error without a message')
      }
      const { kind, message, location } = result.error
      const where = location === undefined ? '' : ` at ${location.module}:${location.line}:${location.column}`
      return left(`an error${kind === undefined ? '' : ` (${kind})`}${where}: ${message}`)
    }
    default:
      throw new Error(`unknown status ${result.status}`)
  }
}

/**
 * Rewrite a trace of an untyped checker into the ITF that Quint reads, with the Quint
 * names of the state variables.
 *
 * @param variables the Quint name and type of each state variable, by its TLA+ name
 */
export function normalizeItfTrace(
  trace: ItfTrace,
  variables: Map<string, { name: string; type: QuintType }>
): ItfTrace {
  return {
    ...trace,
    vars: trace.vars.map(name => variables.get(name)?.name ?? name),
    states: trace.states.map(state =>
      Object.fromEntries(
        Object.entries(state).map(([name, value]) => {
          const variable = variables.get(name)
          return variable === undefined ? [name, value] : [variable.name, normalizeItfValue(value, variable.type)]
        })
      )
    ),
  }
}

/**
 * Rewrite a value of an untyped checker into the ITF value of the Quint type `type`.
 *
 * TLA+ does not tell a tuple from a sequence, a record or a function on `1..n` from a
 * function, or the empty sequence from the empty function, so such a checker writes an
 * array or an object for them, and `[]` also for the empty set. The type tells them apart,
 * and it tells a variant from a record or a function.
 * A value that the type does not explain is left as it is.
 */
export function normalizeItfValue(value: ItfValue, type: QuintType): ItfValue {
  const tagged = (key: string): any =>
    typeof value === 'object' && !Array.isArray(value) ? (value as any)[key] : undefined
  if (tagged('#unserializable') !== undefined) {
    return value
  }
  switch (type.kind) {
    case 'list':
      return Array.isArray(value) ? value.map(v => normalizeItfValue(v, type.elem)) : value
    case 'set': {
      const elements: ItfValue[] | undefined = Array.isArray(value) ? value : tagged('#set')
      return elements === undefined ? value : { '#set': elements.map(v => normalizeItfValue(v, type.elem)) }
    }
    case 'tup': {
      const elements: ItfValue[] | undefined = Array.isArray(value) ? value : tagged('#tup')
      const fields = rowFields(type.fields)
      return elements === undefined
        ? value
        : { '#tup': elements.map((v, i) => (fields[i] ? normalizeItfValue(v, fields[i].fieldType) : v)) }
    }
    case 'fun': {
      const entries: [ItfValue, ItfValue][] | undefined = Array.isArray(value)
        ? value.map((v, i) => [i + 1, v])
        : tagged('#map') ?? (typeof value === 'object' ? Object.entries(value) : undefined)
      return entries === undefined
        ? value
        : { '#map': entries.map(([k, v]) => [normalizeItfValue(k, type.arg), normalizeItfValue(v, type.res)]) }
    }
    case 'rec': {
      if (typeof value !== 'object') {
        return value
      }
      const fields = rowFields(type.fields)
      return Object.fromEntries(
        Object.entries(value).map(([name, v]) => {
          const field = fields.find(f => f.fieldName === name)
          return [name, field ? normalizeItfValue(v, field.fieldType) : v]
        })
      )
    }
    case 'sum': {
      const field = type.fields.fields.find(f => f.fieldName === tagged('tag'))
      return field === undefined
        ? value
        : { tag: field.fieldName, value: normalizeItfValue(tagged('value'), field.fieldType) }
    }
    default:
      return value
  }
}

function rowFields(row: Row): RowField[] {
  return row.kind === 'row' ? row.fields : []
}
