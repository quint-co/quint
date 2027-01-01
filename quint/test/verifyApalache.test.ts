import { after, before, describe, it } from 'mocha'
import { assert } from 'chai'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { CompiledStage, compile, parse, stage, typecheck } from '../src/cliCommands'
import { loadApalacheConfig } from '../src/cliHelpers'
import { verifyWithApalacheBackend } from '../src/verify'

const counterModule = `
module counter {
  var x: int
  val inv = x.in(0.to(1))
  action init: bool = x' = 0
  action step: bool = x' = x + 2
}
`

/** The counter, compiled with the arguments `args`. */
async function compileCounter(args: object): Promise<CompiledStage> {
  const path = 'mocked/counter.qnt'
  const loaded = {
    args: { input: path, main: 'counter', init: 'init', step: 'step', invariant: 'inv', ...args },
    path,
    sourceCode: new Map([[path, counterModule]]),
    stage: 'loading' as stage,
    warnings: [],
  }
  const compiled = await (await (await parse(loaded)).asyncChain(typecheck)).asyncChain(compile)
  if (compiled.isLeft()) {
    assert.fail(`the counter does not compile: ${compiled.value.msg}`)
  }
  return compiled.value
}

describe('loading an Apalache config', () => {
  let dir: string

  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'quint-apalache-config-'))
  })

  after(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('gives an empty config when no file is given', async () => {
    const compiled = await compileCounter({})

    assert.deepEqual(loadApalacheConfig(compiled, undefined).unwrap(), {})
  })

  it('gives the contents of a valid config file', async () => {
    const compiled = await compileCounter({})
    const path = join(dir, 'valid.json')
    writeFileSync(path, JSON.stringify({ checker: { 'smt-encoding': 'arrays' } }))

    assert.deepEqual(loadApalacheConfig(compiled, path).unwrap(), { checker: { 'smt-encoding': 'arrays' } })
  })

  it('fails with a clear message when the file does not exist', async () => {
    const compiled = await compileCounter({})
    const result = loadApalacheConfig(compiled, join(dir, 'missing.json'))

    assert.isTrue(result.isLeft(), 'expected a failure for a missing config file')
    result.mapLeft(err => {
      assert.include(err.msg, 'failed to read Apalache config')
      assert.include(err.msg, 'ENOENT')
    })
  })

  it('fails with a clear message when the file is not valid JSON', async () => {
    const compiled = await compileCounter({})
    const path = join(dir, 'broken.json')
    writeFileSync(path, '{ not json')
    const result = loadApalacheConfig(compiled, path)

    assert.isTrue(result.isLeft(), 'expected a failure for a malformed config file')
    result.mapLeft(err => assert.include(err.msg, 'failed to read Apalache config'))
  })

  it('makes verification report the failure instead of crashing', async () => {
    const compiled = await compileCounter({
      backend: 'apalache',
      // No server is listening there and the version does not exist: the failure has to come before any
      // connection attempt or download
      serverEndpoint: { hostname: 'localhost', port: 1 },
      apalacheVersion: 'does-not-exist',
      apalacheConfig: join(dir, 'missing.json'),
    })
    const verifying = { ...compiled, stage: 'verifying' as stage }

    const result = await verifyWithApalacheBackend(compiled, verifying, 0)

    assert.isTrue(result.isLeft(), 'expected verification to fail')
    result.mapLeft(err => assert.include(err.msg, 'failed to read Apalache config'))
  })
})
