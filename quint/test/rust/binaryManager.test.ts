import { describe, it } from 'mocha'
import { assert } from 'chai'
import AdmZip from 'adm-zip'
import { Buffer } from 'buffer'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import * as tar from 'tar'
import { extractAsset } from '../../src/rust/binaryManager'

describe('extracting the Rust evaluator archive', () => {
  it('extracts .tar.gz archives into paths containing spaces and shell metacharacters', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'quint-binary-manager-'))
    try {
      const srcDir = join(tmp, 'src')
      const evaluatorDir = join(tmp, 'eval dir; $(echo injected) & echo injected')
      mkdirSync(srcDir)
      mkdirSync(evaluatorDir)

      const executable = 'quint_evaluator'
      const assetName = 'quint_evaluator-x86_64-unknown-linux-gnu.tar.gz'
      writeFileSync(join(srcDir, executable), 'evaluator-binary', { mode: 0o644 })

      const assetPath = join(evaluatorDir, assetName)
      await tar.create({ cwd: srcDir, file: assetPath, gzip: true }, [executable])

      await extractAsset(executable, assetName, assetPath, evaluatorDir)

      const extractedPath = join(evaluatorDir, executable)
      assert.isTrue(existsSync(extractedPath))
      assert.equal(readFileSync(extractedPath, 'utf8'), 'evaluator-binary')
      if (process.platform !== 'win32') {
        assert.notEqual(statSync(extractedPath).mode & 0o111, 0, 'extracted binary should be executable')
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('does not execute shell commands embedded in archive paths', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'quint-binary-manager-'))
    try {
      const marker = join(tmp, 'injected')
      const maliciousPath =
        process.platform === 'win32'
          ? `${join(tmp, 'missing.tar.gz')} & echo injected > "${marker}" & rem`
          : `${join(tmp, 'missing.tar.gz')}; touch "${marker}" #`

      let rejected = false
      try {
        await extractAsset('quint_evaluator', 'quint_evaluator.tar.gz', maliciousPath, tmp)
      } catch {
        rejected = true
      }

      assert.isTrue(rejected, 'expected extraction of a missing archive path to fail')
      assert.isFalse(existsSync(marker), 'shell metacharacters in assetPath must not execute')
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('rejects .tar.gz archives with path traversal entries', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'quint-binary-manager-'))
    try {
      const subDir = join(tmp, 'sub')
      const evaluatorDir = join(tmp, 'out')
      mkdirSync(subDir)
      mkdirSync(evaluatorDir)

      const escapedPath = join(tmp, 'escaped.txt')
      writeFileSync(escapedPath, 'evil')
      writeFileSync(join(subDir, 'quint_evaluator'), 'evaluator-binary')
      const assetPath = join(tmp, 'traversal.tar.gz')
      await tar.create({ cwd: subDir, file: assetPath, gzip: true, preservePaths: true }, [
        'quint_evaluator',
        '../escaped.txt',
      ])
      rmSync(escapedPath)

      let caughtError: any
      try {
        await extractAsset('quint_evaluator', 'traversal.tar.gz', assetPath, evaluatorDir)
      } catch (err) {
        caughtError = err
      }

      assert.isDefined(caughtError, 'expected path traversal archive to be rejected')
      assert.equal(caughtError.code, 'TAR_ENTRY_ERROR')
      assert.isFalse(existsSync(escapedPath), 'path traversal entry must not be written outside evaluatorDir')
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('extracts .zip archives into paths containing spaces and shell metacharacters', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'quint-binary-manager-'))
    try {
      const evaluatorDir = join(tmp, 'eval dir; $(echo injected) & echo injected')
      mkdirSync(evaluatorDir)

      const executable = 'quint_evaluator.exe'
      const assetName = 'quint_evaluator-x86_64-pc-windows-msvc.zip'
      const assetPath = join(evaluatorDir, assetName)

      const zip = new AdmZip()
      zip.addFile(executable, Buffer.from('windows-evaluator-binary'))
      zip.writeZip(assetPath)

      await extractAsset(executable, assetName, assetPath, evaluatorDir)

      const extractedPath = join(evaluatorDir, executable)
      assert.isTrue(existsSync(extractedPath))
      assert.equal(readFileSync(extractedPath, 'utf8'), 'windows-evaluator-binary')
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('throws when the expected executable is missing from a .tar.gz archive', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'quint-binary-manager-'))
    try {
      const srcDir = join(tmp, 'src')
      const evaluatorDir = join(tmp, 'out')
      mkdirSync(srcDir)
      mkdirSync(evaluatorDir)

      writeFileSync(join(srcDir, 'other_file'), 'not-the-evaluator')
      const assetPath = join(tmp, 'quint_evaluator.tar.gz')
      await tar.create({ cwd: srcDir, file: assetPath, gzip: true }, ['other_file'])

      let rejected = false
      try {
        await extractAsset('quint_evaluator', 'quint_evaluator.tar.gz', assetPath, evaluatorDir)
      } catch {
        rejected = true
      }

      assert.isTrue(rejected, 'expected missing executable to fail chmod')
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('throws on unsupported archive formats', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'quint-binary-manager-'))
    try {
      let errMessage = ''
      try {
        await extractAsset('quint_evaluator', 'quint_evaluator.rar', join(tmp, 'quint_evaluator.rar'), tmp)
      } catch (err: any) {
        errMessage = err.message
      }
      assert.include(errMessage, 'Unsupported asset format: quint_evaluator.rar')
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})
