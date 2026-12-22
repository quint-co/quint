import { describe, it } from 'mocha'
import { assert } from 'chai'
import AdmZip from 'adm-zip'
import { Buffer } from 'buffer'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { DEFAULT_MANYAN_VERSION, copyApalacheModules, fetchManyan, manyanReleaseTarget } from '../src/manyan'
import { runTlaChecker } from '../src/tlc'

describe('manyanReleaseTarget', () => {
  it('resolves supported platform/architecture pairs', () => {
    assert.deepEqual(manyanReleaseTarget('darwin', 'arm64', '0.33.2').unwrap(), {
      dirName: 'manyan-0.33.2-macos-arm64',
      ext: '.tar.gz',
      binaryName: 'manyan',
    })
    assert.deepEqual(manyanReleaseTarget('linux', 'x64', '0.33.2').unwrap(), {
      dirName: 'manyan-0.33.2-linux-x86_64',
      ext: '.tar.gz',
      binaryName: 'manyan',
    })
    assert.deepEqual(manyanReleaseTarget('win32', 'x64', '0.33.2').unwrap(), {
      dirName: 'manyan-0.33.2-windows-x86_64',
      ext: '.zip',
      binaryName: 'manyan.exe',
    })
  })

  it('rejects unsupported platforms', () => {
    const res = manyanReleaseTarget('win32', 'arm64', '0.33.2')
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
