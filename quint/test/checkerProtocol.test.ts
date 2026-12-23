import { afterEach, beforeEach, describe, it } from 'mocha'
import { assert } from 'chai'
import { right } from '@sweet-monads/either'
import { Buffer } from 'buffer'
import { createHash } from 'crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs'
import { Server, createServer } from 'http'
import { AddressInfo } from 'net'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { stringify } from 'smol-toml'
import * as tar from 'tar'
import {
  Checker,
  CheckerJob,
  MANIFEST_FILE,
  checkerOptions,
  experimentalCapabilities,
  manifestUrl,
  normalizeItfTrace,
  normalizeItfValue,
  platformKey,
  resolveChecker,
  runChecker,
} from '../src/checkerProtocol'
import { verifySpec } from '../src/cliCommands'
import { communityModulesDir } from '../src/config'
import { sumType, unitType } from '../src/ir/quintTypes'
import { CommandWrapper } from '../src/rust/commandWrapper'
import { COMMIT } from '../src/tla/communityModules'
import { parseTypeOrThrow } from '../src/types/parser'
import { compileText } from './tla/util'

const fakeChecker = join(__dirname, '..', 'testFixture', 'checkerProtocol', 'fake-checker.js')

const job: CheckerJob = {
  modules: [
    { name: 'Spec', text: '---- MODULE Spec ----\n====\n' },
    { name: 'Lib', text: '---- MODULE Lib ----\n====\n' },
  ],
  init: 'q_init',
  step: 'q_step',
  invariants: ['q_inv'],
  options: {},
}

describe('the TLA+ checker standard client', () => {
  let tmp: string
  let server: Server
  /** What the server answers for each path */
  let served: Map<string, string | Buffer>
  let origin: string
  const quintHome = process.env.QUINT_HOME

  beforeEach(async () => {
    tmp = mkdtempSync(join(tmpdir(), 'quint-checker-test-'))
    process.env.QUINT_HOME = join(tmp, 'home')
    served = new Map()
    server = createServer((req, res) => {
      const body = served.get(req.url!)
      res.statusCode = body === undefined ? 404 : 200
      res.end(body)
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterEach(() => {
    server.close()
    rmSync(tmp, { recursive: true, force: true })
    if (quintHome === undefined) {
      delete process.env.QUINT_HOME
    } else {
      process.env.QUINT_HOME = quintHome
    }
  })

  const manifest = (behavior: string, overrides: object = {}) => ({
    protocol: '0.1',
    name: 'fake',
    version: '1.2.0',
    command: ['fake-checker.js', behavior],
    capabilities: ['invariant'],
    ...overrides,
  })

  /** A checker with the given behavior, installed in a folder of its own */
  function installed(behavior: string, overrides: object = {}): Checker {
    const dir = join(tmp, behavior)
    mkdirSync(dir)
    copyFileSync(fakeChecker, join(dir, 'fake-checker.js'))
    writeFileSync(join(dir, MANIFEST_FILE), stringify(manifest(behavior, overrides)))
    return { dir, manifest: manifest(behavior, overrides) }
  }

  /**
   * Serve, at `manifestPath`, the manifest of a checker that says ok and needs Node.js, with an archive
   * for this platform whose checksum is `sha256`, or the right one. The archive holds the checker in a folder.
   */
  async function serveChecker(manifestPath: string, sha256?: string) {
    const contents = join(tmp, 'contents')
    mkdirSync(join(contents, 'fake-1.2.0'), { recursive: true })
    copyFileSync(fakeChecker, join(contents, 'fake-1.2.0', 'fake-checker.js'))
    await tar.create({ cwd: contents, file: join(tmp, 'fake.tar.gz'), gzip: true }, ['fake-1.2.0'])
    const bytes = readFileSync(join(tmp, 'fake.tar.gz'))
    served.set('/fake.tar.gz', bytes)
    const install = {
      [platformKey(process.platform, process.arch)]: {
        url: `${origin}/fake.tar.gz`,
        sha256: sha256 ?? createHash('sha256').update(bytes).digest('hex'),
        strip: 1,
      },
    }
    served.set(manifestPath, stringify(manifest('ok', { install, requirements: ['Node.js'] })))
  }

  const installDir = () => join(tmp, 'home', 'checkers', '127.0.0.1', 'tools', 'fake', '1.2.0')

  describe('running a checker', () => {
    it('reports ok when the checker finds no violation', async () => {
      const outcome = await runChecker(installed('ok'), job, 0)

      assert.deepEqual(outcome.value, {
        status: 'ok',
        search: 'exhaustive',
        stats: { distinctStates: 2 },
        warnings: [],
      })
    })

    it('says which search an ok comes from, with the warnings of the checker', async () => {
      const outcome = await runChecker(installed('sampled'), job, 0)

      assert.deepEqual(outcome.value, {
        status: 'ok',
        search: 'sampled',
        stats: {},
        warnings: ['the invariant is trivially true'],
      })
    })

    it('reports a checker that stopped without a verdict', async () => {
      const outcome = await runChecker(installed('timeout'), job, 0)

      assert.deepEqual(outcome.value, {
        status: 'unknown',
        reason: 'timeout',
        message: undefined,
        stats: { distinctStates: 7 },
        warnings: [],
      })
    })

    it('asks the checker to stop when quint is asked to stop, and reads what it then writes', async () => {
      const running = runChecker(installed('wait'), job, 0)
      setTimeout(() => process.emit('SIGTERM'), 500)

      const outcome = (await running).unwrap()
      assert.deepEqual([outcome.status, (outcome as any).reason], ['unknown', 'interrupted'])
    })

    it('warns when another checker wrote the result than the manifest names', async () => {
      const checker = installed('stranger')

      assert.deepEqual((await runChecker(checker, job, 0)).unwrap().warnings, [
        `the result comes from other 9, and the manifest in ${checker.dir} names fake 1.2.0`,
      ])
    })

    it('sends the capabilities that the check needs and the options', async () => {
      const outcome = await runChecker(installed('echo'), { ...job, options: { depth: 3 } }, 0)

      assert.include(outcome.value, '[["invariant"],{"depth":3}]')
    })

    it('sends a model in another input format in place of the TLA+ modules', async () => {
      const input = { module: 'spec', format: 'quint-ir', file: 'spec.qnt.json', text: '{"modules":[]}' }
      const outcome = await runChecker(installed('echo'), { ...job, modules: [], input }, 0)

      assert.include(outcome.value, 'quint-ir: {"modules":[]}')
    })

    it('reads options by the types that the manifest declares', () => {
      const declared = manifest('ok', {
        options: {
          depth: { type: 'integer' },
          simulate: { type: 'boolean' },
          mode: { type: 'string' },
          fpmem: { type: 'number' },
          engine: { type: 'string', choices: ['cpu', 'gpu'] },
        },
      })

      assert.deepEqual(
        checkerOptions(declared, ['depth=3', 'simulate=true', 'mode=a=b', 'fpmem=0.25', 'engine=gpu']).value,
        { depth: 3, simulate: true, mode: 'a=b', fpmem: 0.25, engine: 'gpu' }
      )
      assert.include(checkerOptions(declared, ['engine=fpga']).value, 'engine (cpu | gpu)')
      assert.include(checkerOptions(declared, ['depth=0.5']).value, '--backend-option depth=0.5 is not')
      assert.include(checkerOptions(declared, ['depth=deep']).value, '--backend-option depth=deep is not')
      assert.include(checkerOptions(manifest('ok'), ['bound=3']).value, 'which has no options')
    })

    it('reads the violated property and its trace', async () => {
      const outcome = await runChecker(installed('violation'), job, 0)

      assert.isTrue(outcome.isRight(), `${outcome.value}`)
      const violations = outcome.unwrap().status === 'violation' ? (outcome.unwrap() as any).violations : []
      assert.deepEqual(
        violations.map((v: any) => [v.kind, v.name, v.trace.states.length, v.trace.loop]),
        [['invariant', 'q_inv', 2, 0]]
      )
    })

    it('reports the error that the checker reports', async () => {
      const outcome = await runChecker(installed('error'), job, 0)

      assert.equal(outcome.value, 'The checker fake 1.2.0 reported an error (parse) at Spec:3:5: unexpected token')
    })

    it('reports a checker that leaves no result as failed, with the end of its output', async () => {
      const outcome = await runChecker(installed('crash'), job, 0)

      assert.isTrue(outcome.isLeft())
      assert.include(outcome.value, 'The checker fake 1.2.0 failed: it left no valid result.json')
      assert.include(outcome.value, 'fake checker: out of memory')
    })

    it('does not run a checker that lacks a capability the check needs', async () => {
      const outcome = await runChecker(installed('crash'), { ...job, temporal: 'q_temporalProps' }, 0)

      assert.equal(
        outcome.value,
        'The checker fake 1.2.0 cannot run this check: its manifest does not list the capability temporal'
      )
    })

    it('runs a check that needs a capability the checker lists as experimental, and names the capability', async () => {
      const checker = installed('ok', { experimentalCapabilities: ['temporal'] })
      const config = { ...job, temporal: 'q_temporalProps' }

      assert.deepEqual(experimentalCapabilities(checker.manifest, config), ['temporal'])
      assert.deepEqual(experimentalCapabilities(checker.manifest, job), [])
      assert.isTrue((await runChecker(checker, config, 0)).isRight())
    })
  })

  describe('finding a checker', () => {
    it('reads a checker from its install folder', async () => {
      const checker = installed('ok')

      const resolved = await resolveChecker(checker.dir, undefined, { install: false })

      assert.deepEqual(resolved.value, checker)
    })

    it('names the folder and the manifest that a missing local checker needs', async () => {
      const dir = join(tmp, 'nowhere')

      const resolved = await resolveChecker(dir, undefined, { install: false })

      assert.equal(
        resolved.value,
        `The checker is not installed: ${join(dir, MANIFEST_FILE)} does not exist.\n` +
          `It is expected in the folder ${dir}, which holds its manifest ${MANIFEST_FILE} and the command that the manifest names.`
      )
    })

    it('takes the manifest of a repository from its default branch, or from a tag', () => {
      assert.equal(
        manifestUrl('https://github.com/tools/fake', undefined).value,
        'https://raw.githubusercontent.com/tools/fake/HEAD/tla-checker.toml'
      )
      assert.equal(
        manifestUrl('https://github.com/tools/fake.git', 'v1.2.0').value,
        'https://raw.githubusercontent.com/tools/fake/v1.2.0/tla-checker.toml'
      )
      assert.equal(
        manifestUrl('https://gitlab.com/group/tools/fake/', 'v1.2.0').value,
        'https://gitlab.com/group/tools/fake/-/raw/v1.2.0/tla-checker.toml'
      )
      assert.equal(
        manifestUrl('https://example.org/fake/tla-checker.toml', undefined).value,
        'https://example.org/fake/tla-checker.toml'
      )
    })

    it('refuses a tag for the URL of a manifest, and a repository whose manifest has no known address', () => {
      assert.isTrue(manifestUrl('https://example.org/fake/tla-checker.toml', 'v1.2.0').isLeft())
      assert.include(manifestUrl('https://example.org/tools/fake', undefined).value, 'give the URL of its manifest')
    })

    it('installs the version that the manifest names, once the checksum of its archive matches', async () => {
      await serveChecker(`/tools/fake/${MANIFEST_FILE}`)

      const resolved = await resolveChecker(`${origin}/tools/fake/${MANIFEST_FILE}`, undefined, { install: true })

      assert.isTrue(resolved.isRight(), `${resolved.value}`)
      assert.equal(resolved.unwrap().dir, installDir())
      assert.isTrue(existsSync(join(installDir(), MANIFEST_FILE)))
      assert.equal((await runChecker(resolved.unwrap(), job, 0)).unwrap().status, 'ok')
    })

    it('installs a checker from the URL of its manifest when the user agrees', async () => {
      await serveChecker(`/tools/fake/${MANIFEST_FILE}`)
      const questions: string[] = []
      const ask = async (question: string) => {
        questions.push(question)
        return true
      }

      const resolved = await resolveChecker(`${origin}/tools/fake/${MANIFEST_FILE}`, undefined, { install: false, ask })

      assert.equal(resolved.unwrap().dir, installDir())
      assert.lengthOf(questions, 1)
      assert.match(questions[0], /^The checker fake 1.2.0 is not installed. Installing it downloads\n {2}http:/)
      assert.include(
        questions[0],
        `and unpacks it into ${installDir()}, for quint to run.\nIt needs Node.js.\nInstall it? (y/N) `
      )
    })

    it('does not install a checker that the user declines', async () => {
      await serveChecker(`/tools/fake/${MANIFEST_FILE}`)

      const resolved = await resolveChecker(`${origin}/tools/fake/${MANIFEST_FILE}`, undefined, {
        install: false,
        ask: async () => false,
      })

      assert.include(resolved.value, 'its installation was declined')
      assert.isFalse(existsSync(installDir()))
    })

    it('does not install without a terminal unless --install-backend is given', async () => {
      await serveChecker(`/tools/fake/${MANIFEST_FILE}`)

      const resolved = await resolveChecker(`${origin}/tools/fake/${MANIFEST_FILE}`, undefined, { install: false })

      assert.isTrue(resolved.isLeft())
      assert.match(
        resolved.value as string,
        /^The checker fake 1.2.0 is not installed: there is no terminal to ask whether to install it from http:/
      )
      assert.include(
        resolved.value,
        `It is expected in the folder ${installDir()}, which holds its manifest ${MANIFEST_FILE} ` +
          `and the command ${join(installDir(), 'fake-checker.js')}.\n` +
          'Install it there by hand, or pass --install-backend for quint to install it from an archive of its manifest.'
      )
      assert.isFalse(existsSync(installDir()))
    })

    it('does not install an archive whose checksum does not match', async () => {
      await serveChecker(`/tools/fake/${MANIFEST_FILE}`, '0'.repeat(64))

      const resolved = await resolveChecker(`${origin}/tools/fake/${MANIFEST_FILE}`, undefined, { install: true })

      assert.include(resolved.value, 'Checksum mismatch')
      assert.include(resolved.value, installDir())
      assert.notInclude(resolved.value, '--install-backend')
      assert.isFalse(existsSync(installDir()))
    })

    it('uses a checker that was installed by hand in the expected folder', async () => {
      served.set(`/tools/fake/${MANIFEST_FILE}`, stringify(manifest('ok')))
      mkdirSync(installDir(), { recursive: true })
      copyFileSync(fakeChecker, join(installDir(), 'fake-checker.js'))
      writeFileSync(join(installDir(), MANIFEST_FILE), stringify(manifest('ok')))

      const resolved = await resolveChecker(`${origin}/tools/fake/${MANIFEST_FILE}`, undefined, { install: false })

      assert.equal(resolved.unwrap().dir, installDir())
    })

    it('refuses an installed version whose manifest has changed at its source', async () => {
      await serveChecker(`/tools/fake/${MANIFEST_FILE}`)
      await resolveChecker(`${origin}/tools/fake/${MANIFEST_FILE}`, undefined, { install: true })
      served.set(`/tools/fake/${MANIFEST_FILE}`, stringify(manifest('violation')))

      const resolved = await resolveChecker(`${origin}/tools/fake/${MANIFEST_FILE}`, undefined, { install: true })

      assert.include(resolved.value, `differs from the manifest of the installed checker fake 1.2.0 in ${installDir()}`)
    })

    it('names the installed folder when the manifest cannot be fetched', async () => {
      await serveChecker(`/tools/fake/${MANIFEST_FILE}`)
      await resolveChecker(`${origin}/tools/fake/${MANIFEST_FILE}`, undefined, { install: true })
      served.clear()

      const resolved = await resolveChecker(`${origin}/tools/fake/${MANIFEST_FILE}`, undefined, { install: false })

      assert.include(resolved.value, 'HTTP 404')
      assert.include(resolved.value, installDir())
      assert.include(resolved.value, `--backend ${join(dirname(installDir()), '<version>')}`)
    })

    it('names the folder of the checker when the manifest cannot be fetched and no version is installed', async () => {
      const resolved = await resolveChecker(`${origin}/tools/fake/${MANIFEST_FILE}`, undefined, { install: false })

      assert.include(resolved.value, `No version is installed in ${dirname(installDir())}`)
    })
  })

  describe('verifying with a checker', () => {
    const source = `module m {
      var x: int
      action init = x' = Set(1).getOnlyElement()
      action step = x' = [x, 2].foldl(0, iadd)
      val inv = Set(1).allListsUpTo(2).contains([1]) and range(1, 2) == [1]
    }`

    it('writes the TLA+ job with all required source modules and no library metadata', async () => {
      const checker = installed('capture')
      const library = join(communityModulesDir(COMMIT), 'modules')
      const files = ['SequencesExt.tla', 'FiniteSetsExt.tla', 'Folds.tla', 'Functions.tla']
      mkdirSync(library, { recursive: true })
      files.forEach(file => writeFileSync(join(library, file), `the text of ${file}`))
      const compiled = await compileText(source, { backend: checker.dir, invariant: 'inv', verbosity: 0 })
      const result = await verifySpec(compiled)

      assert.isTrue(result.isRight())
      const dir = join(checker.dir, 'job')
      assert.sameMembers(readdirSync(dir), ['request.json', 'm.cfg', 'm.tla', ...files])
      const request = JSON.parse(readFileSync(join(dir, 'request.json'), 'utf8'))
      assert.notProperty(request, 'libraries')
      assert.notProperty(request, 'input')
      assert.include(readFileSync(join(dir, 'm.tla'), 'utf8'), 'TLC, SequencesExt, FiniteSetsExt\n')
      for (const file of files) {
        assert.equal(readFileSync(join(dir, file), 'utf8'), `the text of ${file}`)
      }
    })

    it('sends only the Quint IR and Quint names to a checker that reads it', async () => {
      const checker = installed('capture', { inputFormats: ['quint-ir'] })
      const compiled = await compileText(source, { backend: checker.dir, invariant: 'inv', verbosity: 0 })
      const result = await verifySpec(compiled)

      assert.isTrue(result.isRight())
      const dir = join(checker.dir, 'job')
      assert.sameMembers(readdirSync(dir), ['request.json', 'm.cfg', 'm.qnt.json'])
      const request = JSON.parse(readFileSync(join(dir, 'request.json'), 'utf8'))
      assert.notProperty(request, 'libraries')
      assert.deepEqual(request.input, { format: 'quint-ir', file: 'm.qnt.json' })
      assert.include(readFileSync(join(dir, request.input.file), 'utf8'), 'allListsUpTo')
      assert.equal(readFileSync(join(dir, request.config), 'utf8'), 'INIT q::init\nNEXT q::step\nINVARIANT q::inv\n')
    })

    it('refuses a search of observations that the checker cannot run, before running it', async () => {
      const checker = installed('crash', { capabilities: ['temporal'] })
      const compiled = await compileText(
        "module m { var x: int\n action init = x' = 0\n action step = x' = x\n observation one = x == 1 }",
        { backend: checker.dir, searchObservations: true, verbosity: 0 }
      )

      const result = await verifySpec(compiled)

      assert.isTrue(result.isLeft())
      assert.include((result.value as any).msg, 'does not list the capability invariant')
    })

    it('does not start the Rust evaluator for a counterexample when no invariant is checked', async () => {
      const checker = installed('temporal', { capabilities: ['invariant', 'temporal'] })
      const compiled = await compileText(
        "module m { var x: int\n action init = x' = 0\n action step = x' = x\n temporal moves = eventually(x == 1) }",
        { backend: checker.dir, temporal: 'moves', verbosity: 2 }
      )
      const original = CommandWrapper.prototype.evaluateAtState
      let calls = 0
      CommandWrapper.prototype.evaluateAtState = async () => {
        calls++
        return right([])
      }
      try {
        await verifySpec(compiled)
      } finally {
        CommandWrapper.prototype.evaluateAtState = original
      }
      assert.equal(calls, 0)
    })
  })
})

describe('normalizing the ITF of an untyped checker', () => {
  const normalize = (value: any, type: string) => normalizeItfValue(value, parseTypeOrThrow(type))

  it('reads an array as a tuple, a list, a set or a map, as the type says', () => {
    assert.deepEqual(normalize([1, 'a'], '(int, str)'), { '#tup': [1, 'a'] })
    assert.deepEqual(normalize([1, 2], 'List[int]'), [1, 2])
    assert.deepEqual(normalize([], 'Set[int]'), { '#set': [] })
    assert.deepEqual(normalize([], 'int -> str'), { '#map': [] })
    assert.deepEqual(normalize(['a', 'b'], 'int -> str'), {
      '#map': [
        [1, 'a'],
        [2, 'b'],
      ],
    })
  })

  it('reads an object as a map or a record, as the type says', () => {
    assert.deepEqual(normalize({ a: [1, 2] }, 'str -> (int, int)'), { '#map': [['a', { '#tup': [1, 2] }]] })
    assert.deepEqual(normalize({ a: [1, 2] }, '{ a: (int, int) }'), { a: { '#tup': [1, 2] } })
    assert.deepEqual(normalize([], '{}'), {})
  })

  it('normalizes the values inside sets, maps and variants', () => {
    assert.deepEqual(normalize({ '#set': [[1, 2]] }, 'Set[(int, int)]'), { '#set': [{ '#tup': [1, 2] }] })
    assert.deepEqual(normalize({ '#map': [[[1, 2], []]] }, '(int, int) -> Set[int]'), {
      '#map': [[{ '#tup': [1, 2] }, { '#set': [] }]],
    })
    const option = sumType([
      ['Some', parseTypeOrThrow('(int, int)')],
      ['None', unitType(0n)],
    ])
    assert.deepEqual(normalizeItfValue({ tag: 'Some', value: [1, 2] }, option), {
      tag: 'Some',
      value: { '#tup': [1, 2] },
    })
    assert.deepEqual(normalizeItfValue({ tag: 'None', value: { tag: 'UNIT' } }, option), {
      tag: 'None',
      value: { tag: 'UNIT' },
    })
  })

  it('names the variables of a trace as Quint does', () => {
    const trace = { vars: ['a_pair'], states: [{ '#meta': { index: 0 }, a_pair: [1, 'a'] }], loop: 0 }
    const variables = new Map([['a_pair', { name: 'a::pair', type: parseTypeOrThrow('(int, str)') }]])

    assert.deepEqual(normalizeItfTrace(trace, variables), {
      vars: ['a::pair'],
      states: [{ '#meta': { index: 0 }, 'a::pair': { '#tup': [1, 'a'] } }],
      loop: 0,
    })
  })
})
