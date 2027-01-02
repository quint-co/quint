import { describe, it } from 'mocha'
import { assert } from 'chai'
import AdmZip from 'adm-zip'
import { Buffer } from 'buffer'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawnSync } from 'child_process'
import {
  DEFAULT_MANYAN_VERSION,
  copyApalacheModules,
  fetchManyan,
  manyanArgs,
  manyanRefusals,
  manyanReleaseTarget,
} from '../src/manyan'
import { runTlaChecker, verify as runTlc } from '../src/tlc'

describe('manyanReleaseTarget', () => {
  it('resolves supported platform/architecture pairs', () => {
    assert.deepEqual(manyanReleaseTarget('darwin', 'arm64', '0.40.3').unwrap(), {
      dirName: 'manyan-0.40.3-macos-arm64',
      ext: '.tar.gz',
      binaryName: 'manyan',
    })
    assert.deepEqual(manyanReleaseTarget('linux', 'x64', '0.40.3').unwrap(), {
      dirName: 'manyan-0.40.3-linux-x86_64',
      ext: '.tar.gz',
      binaryName: 'manyan',
    })
    assert.deepEqual(manyanReleaseTarget('win32', 'x64', '0.40.3').unwrap(), {
      dirName: 'manyan-0.40.3-windows-x86_64',
      ext: '.zip',
      binaryName: 'manyan.exe',
    })
  })

  it('rejects unsupported platforms', () => {
    const res = manyanReleaseTarget('win32', 'arm64', '0.40.3')
    assert.isTrue(res.isLeft())
  })
})

describe('fetchManyan', () => {
  it('returns the cached binary without downloading when already installed', async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'quint-manyan-test-'))
    const prevHome = process.env.QUINT_HOME
    try {
      process.env.QUINT_HOME = tmpHome
      const target = manyanReleaseTarget(process.platform, process.arch, DEFAULT_MANYAN_VERSION).unwrap()
      const binDir = path.join(tmpHome, `manyan-dist-${DEFAULT_MANYAN_VERSION}`, target.dirName)
      const binPath = path.join(binDir, target.binaryName)
      fs.mkdirSync(binDir, { recursive: true })
      fs.writeFileSync(binPath, '')

      const res = await fetchManyan()
      assert.isTrue(res.isRight())
      assert.equal(res.value, binPath)
    } finally {
      if (prevHome === undefined) {
        delete process.env.QUINT_HOME
      } else {
        process.env.QUINT_HOME = prevHome
      }
      fs.rmSync(tmpHome, { recursive: true, force: true })
    }
  })
})

describe('copyApalacheModules', () => {
  it('extracts and caches Apalache TLA+ modules from the JAR into the target directory', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quint-manyan-mods-'))
    try {
      const jarPath = path.join(tmpDir, 'apalache.jar')
      const zip = new AdmZip()
      zip.addFile('tla2sany/StandardModules/Apalache.tla', Buffer.from('---- MODULE Apalache ----\n====\n'))
      zip.addFile('tla2sany/StandardModules/Variants.tla', Buffer.from('---- MODULE Variants ----\n====\n'))
      zip.writeZip(jarPath)

      const target1 = path.join(tmpDir, 'run1')
      fs.mkdirSync(target1)
      await copyApalacheModules(jarPath, target1)
      assert.isTrue(fs.existsSync(path.join(target1, 'Apalache.tla')))
      assert.isTrue(fs.existsSync(path.join(target1, 'Variants.tla')))
      assert.isFalse(fs.existsSync(path.join(target1, 'Option.tla')))

      // Second call uses the cached modules directory even if the JAR is removed
      fs.unlinkSync(jarPath)
      const target2 = path.join(tmpDir, 'run2')
      fs.mkdirSync(target2)
      await copyApalacheModules(jarPath, target2)
      assert.equal(fs.readFileSync(path.join(target2, 'Variants.tla'), 'utf-8'), '---- MODULE Variants ----\n====\n')
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})

describe('runTlaChecker', () => {
  it('succeeds on exit 0 and cleans up tmpDir', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quint-checker-'))
    const res = await runTlaChecker(process.execPath, ['-e', 'process.exit(0)'], tmpDir, [], 0, 'Manyan')
    assert.isTrue(res.isRight())
    assert.isFalse(fs.existsSync(tmpDir))
  })

  it('reports violated invariant on TLC violation exit code', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quint-checker-'))
    const script = 'console.log("Error: Invariant q_inv is violated."); process.exit(12)'
    const res = await runTlaChecker(process.execPath, ['-e', script], tmpDir, ['q::inv'], 0, 'Manyan')
    assert.isTrue(res.isLeft())
    if (res.isLeft()) {
      assert.isTrue(res.value.isViolation)
      assert.equal(res.value.violatedInvariant, 'q::inv')
    }
    assert.isFalse(fs.existsSync(tmpDir))
  })

  it('reports backend label on non-violation error', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quint-checker-'))
    const res = await runTlaChecker(process.execPath, ['-e', 'process.exit(1)'], tmpDir, [], 0, 'Manyan')
    assert.isTrue(res.isLeft())
    if (res.isLeft()) {
      assert.isFalse(res.value.isViolation)
      assert.equal(res.value.explanation, 'Manyan error (see output above)')
    }
  })
})

describe('the command line of Manyan', () => {
  it('is as it was without --manyan-backend', () => {
    assert.deepEqual(manyanArgs('M.tla', '/out', undefined).unwrap(), ['-deadlock', '-workers', 'auto', 'M.tla'])
    assert.deepEqual(manyanArgs('M.tla', '/out', 4).unwrap(), ['-deadlock', '-workers', '4', 'M.tla'])
  })

  it('runs the checker with the options of TLC, as Manyan names them', () => {
    assert.deepEqual(manyanArgs('M.tla', '/out', undefined, { backend: 'tlc-rs@0.10.1' }).unwrap(), [
      '-backend',
      'tlc-rs@0.10.1',
      '-deadlock',
      '-workers',
      'auto',
      'M.tla',
    ])
  })

  it('runs Apalache with its length and output directory, and with no workers', () => {
    assert.deepEqual(manyanArgs('M.tla', '/out', undefined, { backend: 'apalache', length: 7 }).unwrap(), [
      '-backend',
      'apalache',
      '-length',
      '7',
      '--',
      '--out-dir=/out',
      'M.tla',
    ])
    assert.match(manyanArgs('M.tla', '/out', 2, { backend: 'apalache' }).value as string, /workers.*apalache/)
  })
})

describe('the options of quint verify that Manyan has no counterpart of', () => {
  const options = { maxSteps: 10 }

  it('refuses none when none is given, with the default --max-steps', () => {
    assert.deepEqual(manyanRefusals(options), [])
    assert.deepEqual(manyanRefusals({ ...options, manyanBackend: 'tlc-rs' }), [])
  })

  it('names each option that is given', () => {
    const refusals = manyanRefusals({
      ...options,
      outItf: 'out.itf.json',
      apalacheConfig: 'apa.json',
      inductiveInvariant: 'inv',
      randomTransitions: true,
      maxStepsGiven: true,
    })
    assert.sameMembers(
      refusals.map(r => r.split(' ')[0]),
      ['--out-itf', '--apalache-config', '--inductive-invariant', '--random-transitions', '--max-steps']
    )
  })

  it('names the checker that Manyan was asked to run', () => {
    assert.deepEqual(manyanRefusals({ ...options, manyanBackend: 'tlc-rs@0.10.1', outItf: 'o.json' }), [
      "--out-itf has no counterpart in Manyan's checker tlc-rs@0.10.1",
    ])
  })

  it('accepts --max-steps for Apalache, which has -length', () => {
    assert.deepEqual(manyanRefusals({ ...options, manyanBackend: 'apalache@0.62.4', maxStepsGiven: true }), [])
  })

  it('refuses --observation for Apalache, which does not name the invariant it violates', () => {
    const given = { ...options, observation: ['two'], searchObservations: true }
    assert.deepEqual(manyanRefusals({ ...given, manyanBackend: 'tlc-rs' }), [])
    assert.deepEqual(manyanRefusals({ ...given, manyanBackend: 'apalache@0.62.4' }), [
      "--observation has no counterpart in Manyan's checker apalache@0.62.4",
      "--search-observations has no counterpart in Manyan's checker apalache@0.62.4",
    ])
  })

  it('refuses a checker that is not NAME or NAME@VERSION', () => {
    for (const backend of ['', '-tlc', 'tlc;rm', 'tlc@', 'a b']) {
      assert.lengthOf(manyanRefusals({ ...options, manyanBackend: backend }), 1, backend)
    }
  })
})

describe('the TLC backend', function () {
  // Runs a fake `java`, so it needs a shell
  const itUnix = process.platform === 'win32' ? it.skip : it

  itUnix('runs java with the arguments it ran with before --manyan-backend', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'quint-tlc-test-'))
    const prevHome = process.env.QUINT_HOME
    const prevPath = process.env.PATH
    try {
      process.env.QUINT_HOME = home
      const jar = path.join(home, 'apalache-dist-0.0.0', 'apalache', 'lib', 'apalache.jar')
      fs.mkdirSync(path.dirname(jar), { recursive: true })
      fs.writeFileSync(jar, '')
      const bin = path.join(home, 'bin')
      fs.mkdirSync(bin)
      fs.writeFileSync(path.join(bin, 'java'), `#!/bin/sh\nprintf '%s\\n' "$@" > "${home}/argv"\n`, { mode: 0o755 })
      process.env.PATH = `${bin}${path.delimiter}${prevPath}`

      const config = { tlaCode: '', moduleName: 'M', invariants: [], hasTemporal: false }
      const res = await runTlc(config, '0.0.0', {}, 0)
      assert.isTrue(res.isRight())

      const argv = fs.readFileSync(path.join(home, 'argv'), 'utf-8').split('\n')
      const metadir = argv[argv.indexOf('-metadir') + 1]
      assert.deepEqual(argv.slice(0, -1), [
        '-Xmx8G',
        '-Xss515m',
        `-Djava.io.tmpdir=${metadir}`,
        '-cp',
        jar,
        'tlc2.TLC',
        '-deadlock',
        '-workers',
        'auto',
        '-metadir',
        metadir,
        path.join(metadir, 'M.tla'),
      ])
    } finally {
      process.env.PATH = prevPath
      if (prevHome === undefined) {
        delete process.env.QUINT_HOME
      } else {
        process.env.QUINT_HOME = prevHome
      }
      fs.rmSync(home, { recursive: true, force: true })
    }
  })
})

describe('quint verify --backend manyan', function () {
  // These run the real CLI, and Manyan and its checkers, which they download on first use
  this.timeout(600000)

  const fixtures = path.join(__dirname, '..', 'testFixture', 'apalache')
  const cli = path.join(__dirname, '..', 'src', 'cli.ts')

  function quint(...args: string[]): { status: number | null; output: string } {
    const res = spawnSync(
      process.execPath,
      ['-r', require.resolve('ts-node/register/transpile-only'), cli, 'verify', ...args],
      {
        cwd: fs.mkdtempSync(path.join(os.tmpdir(), 'quint-verify-cwd-')),
        encoding: 'utf-8',
        env: { ...process.env, TS_NODE_PROJECT: path.join(__dirname, '..', 'tsconfig.json') },
      }
    )
    return { status: res.status, output: res.stdout + res.stderr }
  }

  const passes = path.join(fixtures, 'tlcCounter.qnt')
  const violates = path.join(fixtures, 'violateOnFive.qnt')

  // undefined is Manyan's own check
  for (const checker of [undefined, 'tlc-rs', 'apalache']) {
    const manyan = checker === undefined ? [] : ['--manyan-backend', checker]
    const name = checker ?? 'Manyan'

    it(`exits 0 for a spec that holds, checked by ${name}`, () => {
      // Apalache checks for deadlock, which the counter reaches, so it checks the first 3 steps of the other spec
      const res =
        checker === 'apalache'
          ? quint(violates, '--backend', 'manyan', ...manyan, '--invariant', 'inv', '--max-steps', '3')
          : quint(passes, '--backend', 'manyan', ...manyan, '--invariant', 'inv')
      assert.equal(res.status, 0, res.output)
      assert.include(res.output, 'No violation found')
    })

    it(`exits 1 with a trace for a spec that violates its invariant, checked by ${name}`, () => {
      const res = quint(violates, '--backend', 'manyan', ...manyan, '--invariant', 'inv')
      assert.equal(res.status, 1, res.output)
      assert.include(res.output, 'found a counterexample')
      if (checker === 'apalache') {
        // Apalache writes its trace to files, which the output names
        const trace = res.output.match(/(\S+violation1\.itf\.json)/)
        assert.isNotNull(trace, res.output)
        assert.isTrue(fs.existsSync(trace![1]), trace![1])
      } else {
        assert.include(res.output, 'n = 5')
      }
    })
  }

  it('reports a deadlock when Apalache checks, as it does under --backend apalache', () => {
    const res = quint(path.join(fixtures, 'deadlock.qnt'), '--backend', 'manyan', '--manyan-backend', 'apalache')
    assert.equal(res.status, 1, res.output)
    assert.include(res.output, 'found a counterexample')
  })

  it('refuses an option that Manyan has no counterpart of, and runs nothing', () => {
    const res = quint(violates, '--backend', 'manyan', '--manyan-backend', 'tlc-rs', '--out-itf', 'o.json')
    assert.equal(res.status, 1, res.output)
    assert.include(res.output, "--out-itf has no counterpart in Manyan's checker tlc-rs")
    assert.notInclude(res.output, 'Compiling to TLA+')
  })

  it('refuses --manyan-backend for the other backends', () => {
    for (const backend of ['tlc', 'apalache']) {
      const res = quint(violates, '--backend', backend, '--manyan-backend', 'tlc-rs')
      assert.equal(res.status, 1, res.output)
      assert.include(res.output, '--manyan-backend applies only to --backend manyan')
    }
  })

  it('leaves --max-steps to Apalache and TLC, as before', () => {
    // Apalache stops at 3 steps, before the violation at step 5. TLC does not stop.
    const apalache = quint(violates, '--invariant', 'inv', '--max-steps', '3')
    assert.equal(apalache.status, 0, apalache.output)
    const tlc = quint(violates, '--backend', 'tlc', '--invariant', 'inv', '--max-steps', '3')
    assert.equal(tlc.status, 1, tlc.output)
  })
})
