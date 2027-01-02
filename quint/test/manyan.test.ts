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
  MANYAN_CHECKERS,
  copyApalacheModules,
  fetchManyan,
  manyanArgs,
  manyanRefusals,
  manyanReleaseTarget,
  parseBackend,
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

describe('--backend NAME[@VERSION]', () => {
  it('takes each backend that Quint runs itself, without a version', () => {
    for (const name of ['apalache', 'tlc', 'veil']) {
      assert.deepEqual(parseBackend(name).unwrap(), { name, version: undefined })
    }
  })

  it('refuses a version of a backend that Quint runs itself, and names --apalache-version', () => {
    for (const name of ['apalache', 'tlc', 'veil']) {
      const res = parseBackend(`${name}@1.8`)
      assert.isTrue(res.isLeft(), name)
      assert.include(res.value as string, '--apalache-version')
    }
  })

  it('takes manyan with and without a version', () => {
    assert.deepEqual(parseBackend('manyan').unwrap(), { name: 'manyan', version: undefined })
    assert.deepEqual(parseBackend('manyan@0.40.2').unwrap(), { name: 'manyan', version: '0.40.2' })
  })

  it('takes each checker of the allowlist, with and without a version', () => {
    assert.deepEqual(MANYAN_CHECKERS, ['warpspec', 'everystate', 'tlx'])
    for (const name of MANYAN_CHECKERS) {
      assert.deepEqual(parseBackend(name).unwrap(), { name, version: undefined })
      assert.deepEqual(parseBackend(`${name}@0.4.0`).unwrap(), { name, version: '0.4.0' })
    }
  })

  it('refuses a name that is not in the list, and lists the accepted names', () => {
    for (const spec of ['tlc-rs', 'tlc-rs@0.10.1', 'Manyan', '', '@1', 'tlx@', 'tlx@a b', 'tlx;rm']) {
      const res = parseBackend(spec)
      assert.isTrue(res.isLeft(), spec)
      for (const name of ['apalache', 'tlc', 'veil', 'manyan', ...MANYAN_CHECKERS]) {
        assert.include(res.value as string, name, spec)
      }
    }
  })
})

describe('the command line of Manyan', () => {
  it('runs its own check without a checker', () => {
    assert.deepEqual(manyanArgs('M.tla', undefined).unwrap(), ['-deadlock', '-workers', 'auto', 'M.tla'])
    assert.deepEqual(manyanArgs('M.tla', 4).unwrap(), ['-deadlock', '-workers', '4', 'M.tla'])
  })

  it('runs a checker with no TLC option, as it takes none', () => {
    assert.deepEqual(manyanArgs('M.tla', undefined, 'warpspec@0.4.0').unwrap(), ['-backend', 'warpspec@0.4.0', 'M.tla'])
  })

  it('refuses the workers of --tlc-config for a checker', () => {
    assert.match(manyanArgs('M.tla', 2, 'tlx').value as string, /workers.*tlx/)
  })
})

describe('the options of quint verify that Manyan has no counterpart of', () => {
  const options = { backend: 'manyan' }

  it('refuses none when none is given, with the default --max-steps', () => {
    assert.deepEqual(manyanRefusals(options), [])
    assert.deepEqual(manyanRefusals({ backend: 'tlx' }), [])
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

  it('refuses the same options for every checker, and names it', () => {
    for (const name of MANYAN_CHECKERS) {
      assert.deepEqual(manyanRefusals({ backend: name, outItf: 'o.json', maxStepsGiven: true }), [
        `--out-itf has no counterpart in Manyan's checker ${name}`,
        `--max-steps has no counterpart in Manyan's checker ${name}`,
      ])
    }
  })
})

describe('the TLC backend', function () {
  // Runs a fake `java`, so it needs a shell
  const itUnix = process.platform === 'win32' ? it.skip : it

  itUnix('runs java with the arguments that it ran with before --backend took checkers', async () => {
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

  const passes = path.join(fixtures, 'tlcIdle.qnt')
  const violates = path.join(fixtures, 'violateOnFive.qnt')

  for (const backend of ['manyan', ...MANYAN_CHECKERS]) {
    it(`exits 0 for a spec that holds, checked by ${backend}`, () => {
      const res = quint(passes, '--backend', backend, '--invariant', 'inv')
      assert.equal(res.status, 0, res.output)
      assert.include(res.output, 'No violation found')
    })

    it(`exits 1 with a trace for a spec that violates its invariant, checked by ${backend}`, () => {
      const res = quint(violates, '--backend', backend, '--invariant', 'inv')
      assert.equal(res.status, 1, res.output)
      assert.include(res.output, 'found a counterexample')
    })
  }

  for (const backend of ['manyan', ...MANYAN_CHECKERS]) {
    it(`does not check for a deadlock, as --backend tlc, checked by ${backend}`, () => {
      const res = quint(path.join(fixtures, 'deadlock.qnt'), '--backend', backend)
      assert.equal(res.status, 0, res.output)
      assert.include(res.output, 'No violation found')
    })
  }

  it('runs the release of Manyan that manyan@VERSION names', () => {
    const res = quint(passes, '--backend', 'manyan@0.40.2', '--invariant', 'inv')
    assert.equal(res.status, 0, res.output)
    assert.include(res.output, 'No violation found')
  })

  it('refuses an option that Manyan has no counterpart of, and runs nothing', () => {
    const res = quint(violates, '--backend', 'tlx', '--out-itf', 'o.json')
    assert.equal(res.status, 1, res.output)
    assert.include(res.output, "--out-itf has no counterpart in Manyan's checker tlx")
    assert.notInclude(res.output, 'Compiling to TLA+')
  })

  it('refuses a version of a backend that Quint runs itself, and a name that is not in the list', () => {
    const version = quint(violates, '--backend', 'tlc@1.8')
    assert.equal(version.status, 1, version.output)
    assert.include(version.output, '--apalache-version')
    const unknown = quint(violates, '--backend', 'tlc-rs')
    assert.equal(unknown.status, 1, unknown.output)
    assert.include(unknown.output, 'warpspec, everystate, tlx')
  })

  it('does not know --manyan-backend', () => {
    const res = quint(violates, '--backend', 'manyan', '--manyan-backend', 'tlx')
    assert.equal(res.status, 1, res.output)
    assert.include(res.output, 'Unknown arguments: manyan-backend')
  })

  it('leaves --max-steps to Apalache and TLC, as before', () => {
    // Apalache stops at 3 steps, before the violation at step 5. TLC does not stop.
    const apalache = quint(violates, '--invariant', 'inv', '--max-steps', '3')
    assert.equal(apalache.status, 0, apalache.output)
    const tlc = quint(violates, '--backend', 'tlc', '--invariant', 'inv', '--max-steps', '3')
    assert.equal(tlc.status, 1, tlc.output)
  })
})
