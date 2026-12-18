import { afterEach, describe, it } from 'mocha'
import { assert } from 'chai'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { Buffer } from 'buffer'
import { left, right } from '@sweet-monads/either'
import {
  CLIProcedure,
  CompiledStage,
  ProcedureStage,
  compile,
  outputCompilationTarget,
  outputResult,
  parse,
  stage,
  typecheck,
} from '../src/cliCommands'
import { outputJson, writeOutputToJson } from '../src/cliReporting'
import { compileToTlaplus } from '../src/compileToTlaplus'
import { verifyWithTlcBackend } from '../src/verify'
import { newIdGenerator } from '../src/idGenerator'
import { parsePhase1fromText } from '../src/parsing/quintParserFrontend'
import apalache = require('../src/apalache')

// A big integer and non-ASCII text check that the JSON is written exactly as before.
const counterModule = `
module counter {
  var x: int
  var label: str
  action init = all { x' = 123456789012345678901234567890, label' = "héllo ✓ 😀" }
  action step = all { x' = x + 1, label' = label }
  run twoSteps = init.then(step).then(step)
}
`

const connect = apalache.connect
const directories: string[] = []

afterEach(() => {
  Object.assign(apalache, { connect })
  directories.splice(0).forEach(dir => rmSync(dir, { recursive: true, force: true }))
})

function tempFile(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'quint-compile-output-'))
  directories.push(dir)
  return join(dir, name)
}

async function compileCounter(args: object): Promise<CompiledStage> {
  const path = 'mocked/counter.qnt'
  const loaded = {
    args: { input: path, main: 'counter', target: 'json', ...args },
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

/** The error of a result that must have failed. */
function errorOf<E>(result: { isRight(): boolean; value: unknown }): E {
  if (result.isRight()) assert.fail('expected an error')
  return result.value as E
}

/** Let Apalache answer a translation to TLA+ with `answer`, and record the specs it is sent. */
function mockApalache(answer: apalache.ApalacheResult<string>): string[] {
  const sent: string[] = []
  Object.assign(apalache, {
    connect: async () =>
      right({
        tla: async (config: { source: { content: string } }) => {
          sent.push(config.source.content)
          return answer
        },
      }),
  })
  return sent
}

/** Run `quint compile` from its compiled stage, as the CLI does, and record what it prints. */
async function runCompile(compiled: CompiledStage): Promise<{ stdout: string; stderr: string; exitCode?: number }> {
  const write = process.stdout.write
  const error = console.error
  const exit = process.exit
  let stdout = ''
  let stderr = ''
  let exitCode: number | undefined
  try {
    Object.assign(process.stdout, {
      write: (chunk: string | Uint8Array) => {
        stdout += Buffer.from(chunk).toString('utf8')
        return true
      },
    })
    console.error = (...values: unknown[]) => (stderr += values.join(' ') + '\n')
    process.exit = ((code: number) => (exitCode = code)) as typeof process.exit
    outputResult((await outputCompilationTarget(compiled)) as CLIProcedure<ProcedureStage>)
  } finally {
    Object.assign(process.stdout, { write })
    console.error = error
    process.exit = exit
  }
  return { stdout, stderr, exitCode }
}

describe('quint compile --target json', () => {
  it('prints the JSON of the main module', async () => {
    const compiled = await compileCounter({})
    const { stdout, exitCode } = await runCompile(compiled)

    assert.equal(exitCode, 0)
    assert.equal(stdout, outputJson({ ...compiled, modules: [compiled.mainModule] }))
    assert.include(stdout, '"value":123456789012345678901234567890')
    assert.include(stdout, '"héllo ✓ 😀"')
  })

  it('writes the same JSON to --out and prints nothing', async () => {
    const out = tempFile('counter.json')
    const compiled = await compileCounter({ out })
    const { stdout, exitCode } = await runCompile(compiled)

    assert.equal(exitCode, 0)
    assert.equal(stdout, '')
    assert.equal(readFileSync(out, 'utf8'), outputJson({ ...compiled, modules: [compiled.mainModule] }))
  })

  it('leaves an existing --out file unchanged when writing it fails', () => {
    const out = tempFile('counter.json')
    writeFileSync(out, 'previous')
    const failing = {
      args: {},
      stage: 'compiling',
      get modules(): never {
        throw new Error('cannot serialize')
      },
    } as ProcedureStage

    assert.throws(() => writeOutputToJson(out, failing), /cannot serialize/)
    assert.equal(readFileSync(out, 'utf8'), 'previous')
  })
})

describe('quint compile --target tlaplus', () => {
  it('writes the TLA+ to --out and prints nothing (#2112)', async () => {
    const out = tempFile('counter.tla')
    mockApalache(right('---- MODULE counter ----\n===='))
    const { stdout, exitCode } = await runCompile(await compileCounter({ target: 'tlaplus', out }))

    assert.equal(exitCode, 0)
    assert.equal(stdout, '')
    assert.equal(readFileSync(out, 'utf8'), '---- MODULE counter ----\n====')
  })

  it('leaves --out unchanged and reports the error when Apalache fails (#2112)', async () => {
    const out = tempFile('counter.tla')
    writeFileSync(out, 'previous')
    mockApalache(left({ explanation: 'Apalache failed', errors: [] }))
    const { stdout, stderr, exitCode } = await runCompile(await compileCounter({ target: 'tlaplus', out }))

    assert.equal(exitCode, 1)
    assert.equal(stdout, '')
    assert.include(stderr, 'Apalache failed')
    assert.equal(readFileSync(out, 'utf8'), 'previous')
  })

  it('sends Apalache only what it reads', async () => {
    const sent = mockApalache(left({ explanation: 'stop', errors: [] }))
    await runCompile(await compileCounter({ target: 'tlaplus' }))

    const spec = JSON.parse(sent[0])
    assert.sameMembers(Object.keys(spec), ['stage', 'modules', 'types', 'table'])
    for (const entry of Object.values(spec.table)) {
      assert.sameMembers(Object.keys(entry as object), ['kind', 'id', 'name'])
    }
  })

  it('sends Apalache no lookup table entry for a name that its module does not use', async () => {
    const sent = mockApalache(left({ explanation: 'stop', errors: [] }))
    await runCompile(await compileCounter({ target: 'tlaplus' }))

    const spec = JSON.parse(sent[0])
    const modules = JSON.stringify(spec.modules)
    for (const id of Object.keys(spec.table)) {
      assert.include(modules, `"id":${id},`)
    }
  })

  it('reports a spec too large to be sent to Apalache (#2046)', async () => {
    const compiled = await compileCounter({ target: 'tlaplus' })
    const tooLarge = {
      ...compiled,
      get modules(): never {
        throw new RangeError('Invalid string length')
      },
    }
    const result = await compileToTlaplus(compiled.args.serverEndpoint, '0.62.4', tooLarge, 0)

    assert.match(errorOf<apalache.ApalacheError>(result).explanation, /too large to be sent to Apalache/)
  })
})

describe('quint verify --backend tlc', () => {
  it('reports why Apalache failed to translate the spec', async () => {
    mockApalache(left({ explanation: 'Apalache failed', errors: [] }))
    const compiled = await compileCounter({ target: undefined, backend: 'tlc' })
    const result = await verifyWithTlcBackend(compiled, { ...compiled, status: 'ok' } as any, 0)

    assert.equal(errorOf<{ msg: string }>(result).msg, 'Apalache failed')
  })
})

describe('parsing a spec with a syntax error', () => {
  it('prints nothing on stdout', () => {
    const write = process.stdout.write
    let stdout = ''
    try {
      Object.assign(process.stdout, {
        write: (chunk: string | Uint8Array) => {
          stdout += Buffer.from(chunk).toString('utf8')
          return true
        },
      })
      const parsed = parsePhase1fromText(newIdGenerator(), 'module broken { val x = }\n', 'broken.qnt')
      assert.isNotEmpty(parsed.errors)
    } finally {
      Object.assign(process.stdout, { write })
    }
    assert.equal(stdout, '')
  })
})
