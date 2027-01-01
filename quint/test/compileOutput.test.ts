import { afterEach, describe, it } from 'mocha'
import { assert } from 'chai'
import { mkdtempSync, rmSync, statSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { Buffer, constants } from 'buffer'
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
import { outputJson } from '../src/cliReporting'
import { QuintDeclaration } from '../src/ir/quintIr'
import apalache = require('../src/apalache')

// The emojis put a surrogate pair across every even offset of the label, so one straddles each point where the JSON
// writer splits a long string. The label is longer than the 64 KiB that the writer buffers, so a split lands at the
// end of a buffer. The big integer needs json-bigint's number format.
const counterModule = `
module counter {
  var x: int
  var label: str
  action init = all { x' = 123456789012345678901234567890, label' = "x${'😀'.repeat(40000)}" }
  action step = all { x' = x + 1, label' = label }
}
`

const connect = apalache.connect
const directories: string[] = []

afterEach(() => {
  Object.assign(apalache, { connect })
  directories.splice(0).forEach(dir => rmSync(dir, { recursive: true, force: true }))
})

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

/** Add to the main module definitions whose JSON is longer than the longest string that JavaScript supports. */
function withHugeDefinitions(compiled: CompiledStage): CompiledStage {
  // The definitions share one string, so the stage itself stays small.
  const text = 'x'.repeat(1 << 20)
  const definitions = Array.from(
    { length: Math.ceil(constants.MAX_STRING_LENGTH / text.length) + 1 },
    (_, i): QuintDeclaration => ({
      id: 1_000_000n + 2n * BigInt(i),
      kind: 'def',
      qualifier: 'val',
      name: `text${i}`,
      expr: { id: 1_000_001n + 2n * BigInt(i), kind: 'str', value: text },
    })
  )
  const main = compiled.mainModule
  return { ...compiled, mainModule: { ...main, declarations: [...main.declarations, ...definitions] } }
}

/** Let Apalache answer every translation to TLA+ with an error, and record the specs it is sent. */
function mockApalache(): string[] {
  const sent: string[] = []
  Object.assign(apalache, {
    connect: async () =>
      right({
        tla: async (config: { source: { content: string } }) => {
          sent.push(config.source.content)
          return left({ explanation: 'stop', errors: [] })
        },
      }),
  })
  return sent
}

/** Run `quint compile` from its compiled stage, as the CLI does, passing every chunk it prints to `print`. */
async function runCompile(
  compiled: CompiledStage,
  print: (chunk: Buffer) => void = () => {}
): Promise<{ stderr: string; exitCode?: number }> {
  const write = process.stdout.write
  const error = console.error
  const exit = process.exit
  let stderr = ''
  let exitCode: number | undefined
  try {
    Object.assign(process.stdout, {
      write: (chunk: string | Uint8Array) => {
        print(Buffer.from(chunk))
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
  return { stderr, exitCode }
}

describe('quint compile --target json (#2046)', function () {
  this.timeout(60_000)

  it('prints the same JSON as json-bigint', async () => {
    const compiled = await compileCounter({})
    const chunks: Buffer[] = []
    const { exitCode } = await runCompile(compiled, chunk => chunks.push(chunk))

    assert.equal(exitCode, 0)
    assert.equal(Buffer.concat(chunks).toString('utf8'), outputJson({ ...compiled, modules: [compiled.mainModule] }))
  })

  it('prints JSON longer than the longest string', async () => {
    let printed = 0
    const { exitCode } = await runCompile(withHugeDefinitions(await compileCounter({})), chunk => {
      printed += chunk.length
    })

    assert.equal(exitCode, 0)
    assert.isAbove(printed, constants.MAX_STRING_LENGTH)
  })

  it('writes JSON longer than the longest string to --out', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'quint-compile-output-'))
    directories.push(dir)
    const out = join(dir, 'counter.json')
    const { exitCode } = await runCompile(withHugeDefinitions(await compileCounter({ out })))

    assert.equal(exitCode, 0)
    assert.isAbove(statSync(out).size, constants.MAX_STRING_LENGTH)
  })
})

describe('quint compile --target tlaplus (#2046)', function () {
  this.timeout(60_000)

  it('sends Apalache only the fields it reads', async () => {
    const sent = mockApalache()
    await runCompile(await compileCounter({ target: 'tlaplus' }))

    const spec = JSON.parse(sent[0])
    assert.sameMembers(Object.keys(spec), ['stage', 'modules', 'types', 'table'])
    for (const entry of Object.values(spec.table)) {
      assert.sameMembers(Object.keys(entry as object), ['kind', 'id', 'name'])
    }
  })

  it('reports a spec too large to be sent to Apalache', async () => {
    const sent = mockApalache()
    const { stderr, exitCode } = await runCompile(withHugeDefinitions(await compileCounter({ target: 'tlaplus' })))

    assert.equal(exitCode, 1)
    assert.include(stderr, 'too large to be sent to Apalache')
    assert.isEmpty(sent)
  })
})
