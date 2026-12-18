import { assert } from 'chai'
import { afterEach, describe, it } from 'mocha'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { Buffer } from 'buffer'
import { left, right } from '@sweet-monads/either'
import { just } from '@sweet-monads/maybe'
import { CLIProcedure, CompiledStage, ProcedureStage, outputCompilationTarget, outputResult } from '../src/cliCommands'
import { outputJson } from '../src/cliReporting'
import {
  APALACHE_PROJECTION_CHECKED_VERSION,
  apalacheSpecJson,
  collectModuleIrIds,
  compileToTlaplus,
  projectStageForApalache,
} from '../src/compileToTlaplus'
import { QuintModule } from '../src/ir/quintIr'
import { LookupDefinition, LookupTable } from '../src/names/base'
import { TypeScheme } from '../src/types/base'
import { verifyWithTlcBackend } from '../src/verify'
import apalache = require('../src/apalache')
import translation = require('../src/compileToTlaplus')
import { newIdGenerator } from '../src/idGenerator'
import { parsePhase1fromText } from '../src/parsing/quintParserFrontend'

const originals = {
  connect: apalache.connect,
  compileToTlaplus,
}
const directories: string[] = []

afterEach(() => {
  Object.assign(apalache, { connect: originals.connect })
  Object.assign(translation, { compileToTlaplus: originals.compileToTlaplus })
  directories.splice(0).forEach(path => rmSync(path, { recursive: true, force: true }))
})

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  directories.push(dir)
  return dir
}

function intScheme(): TypeScheme {
  return { type: { kind: 'int' }, typeVariables: new Set(), rowVariables: new Set() }
}

function renderFailure(result: CLIProcedure<ProcedureStage>) {
  const exit = process.exit
  const error = console.error
  const write = process.stdout.write
  const stderr: string[] = []
  const stdout: string[] = []
  try {
    process.exit = ((code?: number) => {
      throw new Error(`exit ${code}`)
    }) as typeof process.exit
    console.error = (...values: unknown[]) => stderr.push(values.map(String).join(' '))
    Object.assign(process.stdout, {
      write: (chunk: string | Uint8Array) => {
        stdout.push(String(chunk))
        return true
      },
    })
    assert.throws(() => outputResult(result), /exit 1/)
  } finally {
    process.exit = exit
    console.error = error
    Object.assign(process.stdout, { write })
  }
  return { stderr: stderr.join('\n'), stdout: stdout.join('') }
}

describe('Apalache post-preparation metadata projection', () => {
  it('was checked against the default Apalache version', () => {
    // When this fails, read APALACHE_PROJECTION_CHECKED_VERSION in src/compileToTlaplus.ts.
    assert.equal(apalache.DEFAULT_APALACHE_VERSION_TAG, APALACHE_PROJECTION_CHECKED_VERSION)
  })

  it('collects lambda parameter IDs, retains absent app target types, ignores bigint literals, and keeps compiler stage intact', () => {
    // 9001n is a lookup target ID intentionally absent from the emitted module syntax;
    // 9002n lives only inside that definition's body and must not be pulled into the projection;
    // 8888n is a QuintInt literal value matching an unrelated table/types entry and must be excluded.
    const module: QuintModule = {
      id: 1n,
      name: 'projection_fixture',
      declarations: [
        {
          kind: 'var',
          id: 10n,
          name: 'x',
          typeAnnotation: { kind: 'int', id: 11n },
        },
        {
          kind: 'def',
          id: 20n,
          name: 'applyHelper',
          qualifier: 'puredef',
          expr: {
            kind: 'lambda',
            id: 21n,
            qualifier: 'puredef',
            params: [
              { id: 101n, name: 'a', typeAnnotation: { kind: 'int', id: 103n } },
              { id: 102n, name: 'b' },
            ],
            expr: {
              kind: 'let',
              id: 22n,
              opdef: {
                kind: 'def',
                id: 401n,
                name: 'localInt',
                qualifier: 'pureval',
                expr: { kind: 'int', id: 301n, value: 8888n },
              },
              expr: {
                kind: 'app',
                id: 201n,
                opcode: 'helper',
                args: [
                  { kind: 'name', id: 202n, name: 'a' },
                  { kind: 'name', id: 203n, name: 'localInt' },
                ],
              },
            },
          },
        },
        {
          kind: 'assume',
          id: 403n,
          name: 'nonempty',
          assumption: { kind: 'bool', id: 404n, value: true },
        },
        {
          kind: 'instance',
          id: 405n,
          protoName: 'Other',
          overrides: [
            [
              { id: 406n, name: 'P' },
              { kind: 'int', id: 407n, value: 1n },
            ],
          ],
          identityOverride: false,
        },
      ],
    }

    const helperTargetDef: LookupDefinition = {
      kind: 'def',
      id: 9001n,
      name: 'helper',
      qualifier: 'puredef',
      expr: { kind: 'int', id: 9002n, value: 42n },
      namespaces: ['other_ns'],
      typeAnnotation: { kind: 'int' },
      depth: 0,
    }
    const unrelatedDef: LookupDefinition = {
      kind: 'def',
      id: 7001n,
      name: 'unusedDef',
      qualifier: 'pureval',
      expr: { kind: 'bool', id: 7002n, value: false },
    }
    const literalCollisionDef: LookupDefinition = {
      kind: 'def',
      id: 8888n,
      name: 'collidingWithLiteralValue',
      qualifier: 'pureval',
      expr: { kind: 'int', id: 8889n, value: 0n },
    }

    const table: LookupTable = new Map<bigint, LookupDefinition>([
      [201n, helperTargetDef],
      [202n, { kind: 'param', id: 101n, name: 'a', depth: 1 }],
      [
        203n,
        {
          kind: 'def',
          id: 401n,
          name: 'localInt',
          qualifier: 'pureval',
          expr: { kind: 'int', id: 301n, value: 8888n },
        },
      ],
      [7001n, unrelatedDef],
      [8888n, literalCollisionDef],
    ])

    const polyHelperScheme: TypeScheme = {
      type: {
        kind: 'oper',
        args: [
          { kind: 'var', name: 'a' },
          {
            kind: 'rec',
            fields: {
              kind: 'row',
              fields: [{ fieldName: 'k', fieldType: { kind: 'int' } }],
              other: { kind: 'var', name: 'r' },
            },
          },
        ],
        res: { kind: 'int' },
      },
      typeVariables: new Set(['a']),
      rowVariables: new Set(['r']),
    }

    const types = new Map<bigint, TypeScheme>([
      [10n, intScheme()],
      [20n, intScheme()],
      [21n, intScheme()],
      [101n, intScheme()],
      [102n, intScheme()],
      [22n, intScheme()],
      [401n, intScheme()],
      [301n, intScheme()],
      [201n, intScheme()],
      [202n, intScheme()],
      [203n, intScheme()],
      [404n, { type: { kind: 'bool' }, typeVariables: new Set(), rowVariables: new Set() }],
      [406n, intScheme()],
      [407n, intScheme()],
      [9001n, polyHelperScheme],
      [9002n, intScheme()],
      [7001n, intScheme()],
      [8888n, intScheme()],
    ])

    const effects = new Map([[20n, { effect: { kind: 'concrete', components: [] }, entityVariables: new Set() }]])
    const stage: ProcedureStage = {
      args: {},
      stage: 'compiling',
      main: 'projection_fixture',
      modules: [module],
      table,
      types,
      effects: effects as unknown as ProcedureStage['effects'],
      warnings: [{ msg: 'keep in full json only' }],
      errors: [],
      invariants: ['inv'],
    }

    const ids = collectModuleIrIds([module])
    // Lambda formal parameter IDs and nested parameter type annotation IDs must be collected.
    assert.isTrue(ids.has(101n))
    assert.isTrue(ids.has(102n))
    assert.isTrue(ids.has(103n))
    // Nested let opdef, literal node ID, assume ID, and instance override LHS param ID must be collected.
    assert.isTrue(ids.has(401n))
    assert.isTrue(ids.has(301n))
    assert.isTrue(ids.has(403n))
    assert.isTrue(ids.has(406n))
    // Application target definition ID absent from syntax and arbitrary QuintInt.value must NOT be in S.
    assert.isFalse(ids.has(9001n))
    assert.isFalse(ids.has(8888n))

    const projected = projectStageForApalache(stage)

    // Table keeps only keys in S, projected strictly to { kind, id, name }.
    assert.deepEqual([...projected.table.keys()], [201n, 202n, 203n])
    assert.deepEqual(projected.table.get(201n), { kind: 'def', id: 9001n, name: 'helper' })
    assert.deepEqual(Object.keys(projected.table.get(201n)!).sort(), ['id', 'kind', 'name'])
    assert.isFalse(projected.table.has(7001n))
    assert.isFalse(projected.table.has(8888n))

    // Types keeps S union retained table target IDs (9001n), with full TypeSchemes and no synthesis.
    assert.isTrue(projected.types.has(101n), 'lambda param 101n type must be retained')
    assert.isTrue(projected.types.has(102n), 'lambda param 102n type must be retained')
    assert.isTrue(projected.types.has(9001n), 'absent app target def 9001n type must be retained')
    assert.deepEqual(projected.types.get(9001n), polyHelperScheme)
    assert.isTrue(projected.types.has(301n))
    assert.isFalse(projected.types.has(9002n), 'target definition body ID must not be retained')
    assert.isFalse(projected.types.has(7001n), 'unused type entry must not be retained')
    assert.isFalse(projected.types.has(8888n), 'bigint literal value must not pull in unrelated type entry')
    assert.isFalse(projected.types.has(1n), 'missing module type entry must not be synthesized')
    assert.isFalse(projected.types.has(403n), 'missing assume type entry must not be synthesized')

    // Serialized Apalache payload contains strictly Apalache's four fields.
    const serialized = JSON.parse(apalacheSpecJson(stage).unwrap())
    assert.deepEqual(Object.keys(serialized).sort(), ['modules', 'stage', 'table', 'types'])
    assert.deepEqual(serialized.table['201'], { kind: 'def', id: 9001, name: 'helper' })
    assert.deepEqual(serialized.types['9001'].typeVariables, ['a'])
    assert.deepEqual(serialized.types['9001'].rowVariables, ['r'])

    // Original compiler stage and ordinary outputJson remain completely intact.
    assert.isTrue(stage.table!.has(7001n))
    assert.isTrue(stage.table!.has(8888n))
    assert.property(stage.table!.get(201n), 'expr')
    const fullJson = JSON.parse(outputJson(stage))
    assert.property(fullJson, 'effects')
    assert.property(fullJson.table, '7001')
    assert.property(fullJson.table['201'], 'expr')
  })
})

function syntheticCompiledStage(out?: string): CompiledStage {
  // q::init calls initHelper, whose full table entry contains an `assign` that convertInit turns into `eq`.
  const initHelperExpr = {
    kind: 'app' as const,
    id: 50n,
    opcode: 'assign',
    args: [
      { kind: 'name' as const, id: 51n, name: 'x' },
      { kind: 'int' as const, id: 52n, value: 0n },
    ],
  }
  const initHelperDef: LookupDefinition = {
    kind: 'def',
    id: 40n,
    name: 'initHelper',
    qualifier: 'action',
    expr: initHelperExpr,
  }
  const mainModule: QuintModule = {
    id: 1n,
    name: 'init_order',
    declarations: [
      { kind: 'var', id: 2n, name: 'x', typeAnnotation: { kind: 'int' } },
      initHelperDef,
      {
        kind: 'def',
        id: 60n,
        name: 'q::init',
        qualifier: 'action',
        expr: { kind: 'name', id: 61n, name: 'initHelper' },
      },
      {
        kind: 'def',
        id: 70n,
        name: 'sampleRun',
        qualifier: 'run',
        expr: { kind: 'bool', id: 71n, value: true },
      },
    ],
  }
  const table: LookupTable = new Map<bigint, LookupDefinition>([
    [51n, { kind: 'var', id: 2n, name: 'x', typeAnnotation: { kind: 'int' } }],
    [61n, initHelperDef],
    [71n, { kind: 'def', id: 70n, name: 'sampleRun', qualifier: 'run', expr: { kind: 'bool', id: 71n, value: true } }],
    [
      999n,
      { kind: 'def', id: 999n, name: 'unrelated', qualifier: 'pureval', expr: { kind: 'int', id: 998n, value: 1n } },
    ],
  ])
  const types = new Map<bigint, TypeScheme>([
    [2n, intScheme()],
    [40n, { type: { kind: 'bool' }, typeVariables: new Set(), rowVariables: new Set() }],
    [50n, { type: { kind: 'bool' }, typeVariables: new Set(), rowVariables: new Set() }],
    [51n, intScheme()],
    [52n, intScheme()],
    [60n, { type: { kind: 'bool' }, typeVariables: new Set(), rowVariables: new Set() }],
    [61n, { type: { kind: 'bool' }, typeVariables: new Set(), rowVariables: new Set() }],
    [70n, { type: { kind: 'bool' }, typeVariables: new Set(), rowVariables: new Set() }],
    [999n, intScheme()],
  ])
  const modes = new Map([
    [40n, 'action' as const],
    [60n, 'action' as const],
  ])
  return {
    args: {
      target: 'tlaplus',
      out,
      verbosity: 0,
      serverEndpoint: { hostname: 'localhost', port: 8822 },
      apalacheVersion: '0.62.4',
    },
    path: 'init_order.qnt',
    sourceCode: new Map([['init_order.qnt', '']]),
    stage: 'compiling',
    warnings: [],
    modules: [mainModule],
    mainModule,
    main: 'init_order',
    defaultModuleName: just('init_order'),
    sourceMap: new Map(),
    table,
    resolver: {} as CompiledStage['resolver'],
    idGen: {} as CompiledStage['idGen'],
    types,
    effects: new Map([[60n, {} as never]]),
    modes,
    invariants: [],
    observations: [],
    stoppingObservations: [],
    keysInvariants: [],
  }
}

// Mocked transport contract tests (NOT real Apalache translation evidence).
describe('post-convertInit compact RPC transport and #2112 output contracts', () => {
  it('runs convertInit before projecting the RPC payload and keeps compiled.table intact', async () => {
    const compiled = syntheticCompiledStage()
    let sentConfig: { source: { kind: string; format: string; content: string } } | undefined
    Object.assign(apalache, {
      connect: async (endpoint: apalache.ServerEndpoint) => {
        assert.deepEqual(endpoint, { hostname: 'localhost', port: 8822 })
        return right({
          tla: async (config: { source: { kind: string; format: string; content: string } }) => {
            sentConfig = config
            return left({ explanation: 'stop at mocked RPC boundary', errors: [] })
          },
        })
      },
    })

    const result = await outputCompilationTarget(compiled)
    assert.isTrue(result.isLeft())
    assert.isDefined(sentConfig)
    assert.strictEqual(sentConfig!.source.kind, 'string')
    assert.strictEqual(sentConfig!.source.format, 'qnt')

    const sent = JSON.parse(sentConfig!.source.content)
    assert.deepEqual(Object.keys(sent).sort(), ['modules', 'stage', 'table', 'types'])
    // Runs were removed and convertInit converted assign -> eq using the unpruned table before projection.
    const decls = sent.modules[0].declarations
    assert.isTrue(decls.every((d: { qualifier?: string }) => d.qualifier !== 'run'))
    const helperDecl = decls.find((d: { name: string }) => d.name === 'initHelper')
    assert.strictEqual(helperDecl.expr.opcode, 'eq')
    // Transport table projected to { kind, id, name } without bodies, and excluded removed run / unrelated entries.
    assert.deepEqual(sent.table['61'], { kind: 'def', id: 40, name: 'initHelper' })
    assert.notProperty(sent.table, '71')
    assert.notProperty(sent.table, '999')
    assert.notProperty(sent.types, '70')
    assert.notProperty(sent.types, '999')
    // Original compiled table still has the full body and unrelated entries.
    assert.property(compiled.table.get(61n), 'expr')
    assert.isTrue(compiled.table.has(999n))
  })

  it('reports a spec too large to be sent to Apalache without connecting to it', async () => {
    const compiled = syntheticCompiledStage()
    const [main] = compiled.modules
    const tooLarge = Object.defineProperty({ ...main }, 'declarations', {
      get(): never {
        throw new RangeError('Invalid string length')
      },
    })
    let connected = false
    Object.assign(apalache, {
      connect: async () => {
        connected = true
        return left({ explanation: 'must not connect', errors: [] })
      },
    })
    const result = await compileToTlaplus(
      { hostname: 'localhost', port: 8822 },
      '0.62.4',
      { ...compiled, modules: [tooLarge] },
      0
    )
    assert.isFalse(connected)
    if (result.isRight()) throw new Error('expected an error')
    assert.match(result.value.explanation, /too large to be sent to Apalache/)
  })

  it('reports only overlong strings as too large for Apalache', () => {
    const tooLarge = apalache.stringForApalache(() => {
      throw new RangeError('Invalid string length')
    })
    assert.isTrue(tooLarge.isLeft())
    const fromBuffer = apalache.stringForApalache(() => {
      throw Object.assign(new Error('Cannot create a string longer than 0x1fffffe8 characters'), {
        code: 'ERR_STRING_TOO_LONG',
      })
    })
    assert.isTrue(fromBuffer.isLeft())
    assert.throws(
      () =>
        apalache.stringForApalache(() => {
          throw new RangeError('Maximum call stack size exceeded')
        }),
      /Maximum call stack/
    )
    assert.deepEqual(apalache.stringForApalache(() => 'spec').unwrap(), 'spec')
  })

  it('preserves explicit remote server endpoints in compileToTlaplus', async () => {
    const compiled = syntheticCompiledStage()
    const remote = { hostname: 'apalache.remote.example', port: 9912 }
    Object.assign(apalache, {
      connect: async (endpoint: apalache.ServerEndpoint) => {
        assert.deepEqual(endpoint, remote)
        return right({
          tla: async (config: { source: { kind: string; format: string; content: string } }) => {
            assert.deepEqual(config, {
              source: { kind: 'string', format: 'qnt', content: apalacheSpecJson(compiled).unwrap() },
            })
            return left({ explanation: 'mocked remote endpoint boundary', errors: [] })
          },
        })
      },
    })
    const result = await compileToTlaplus(remote, '0.62.4', compiled, 0)
    assert.isTrue(result.isLeft())
  })

  it('forwards post-convertInit stage from verifyWithTlcBackend and preserves backend explanation', async () => {
    const compiled = syntheticCompiledStage()
    let sawProjected = false
    Object.assign(translation, {
      compileToTlaplus: async (_endpoint: apalache.ServerEndpoint, _version: string, prepared: ProcedureStage) => {
        const decls = prepared.modules![0].declarations
        assert.isTrue(decls.every(d => d.kind !== 'def' || d.qualifier !== 'run'))
        const projected = projectStageForApalache(prepared)
        assert.isFalse(projected.table.has(999n))
        sawProjected = true
        return left({ explanation: 'exact backend diagnostic', errors: [] })
      },
    })
    const result = await verifyWithTlcBackend(compiled, compiled, 0)
    assert.isTrue(sawProjected)
    assert.isTrue(result.isLeft())
    if (result.isRight()) throw new Error('expected failure')
    assert.strictEqual(result.value.msg, 'exact backend diagnostic')
  })

  for (const fileOutput of [false, true]) {
    it(`writes TLA payload to ${
      fileOutput ? '--out only' : 'stdout only'
    } on success without metadata overwrite (#2112)`, async () => {
      const dir = tempDir('quint-2112-ok-')
      const output = join(dir, 'target.tla')
      const compiled = syntheticCompiledStage(fileOutput ? output : undefined)
      const payload = 'synthetic transport payload; not a real translation\n'
      Object.assign(translation, { compileToTlaplus: async () => right(payload) })
      const originalWrite = process.stdout.write
      const stdout: string[] = []
      let result: CLIProcedure<CompiledStage>
      try {
        Object.assign(process.stdout, {
          write: (chunk: string | Uint8Array) => {
            stdout.push(String(chunk))
            return true
          },
        })
        result = await outputCompilationTarget(compiled)
      } finally {
        Object.assign(process.stdout, { write: originalWrite })
      }
      assert.isTrue(result.isRight())
      if (result.isLeft()) throw new Error(result.value.msg)
      assert.isUndefined(result.value.args.out)
      assert.strictEqual(stdout.join(''), fileOutput ? '' : payload)
      if (fileOutput) assert.strictEqual(readFileSync(output, 'utf8'), payload)
    })
  }

  for (const existing of [false, true]) {
    it(`preserves ${
      existing ? 'an existing' : 'an absent'
    } --out target on TLA failure and reports stderr (#2112)`, async () => {
      const dir = tempDir('quint-2112-fail-')
      const output = join(dir, 'target.tla')
      const previous = Buffer.from('previous target bytes\u0000\n')
      if (existing) writeFileSync(output, previous)
      const compiled = syntheticCompiledStage(output)
      const diagnostic = 'synthetic RPC diagnostic\nall lines must reach stderr'
      Object.assign(translation, {
        compileToTlaplus: async (_endpoint: apalache.ServerEndpoint, _version: string, prepared: ProcedureStage) => {
          assert.isUndefined(prepared.args.out, 'reserve --out before backend invocation')
          return left({ explanation: diagnostic, errors: [] })
        },
      })
      const result = await outputCompilationTarget(compiled)
      assert.strictEqual(compiled.args.out, output, 'do not mutate caller-owned args')
      assert.isTrue(result.isLeft())
      if (result.isRight()) throw new Error('expected failure')
      assert.isUndefined(result.value.stage.args.out)
      const rendered = renderFailure(result)
      assert.include(rendered.stderr, diagnostic)
      assert.strictEqual(rendered.stdout, '')
      if (existing) assert.deepEqual(readFileSync(output), previous)
      else assert.isFalse(existsSync(output))
    })
  }

  for (const target of ['tlaplus', 'TLAPLUS', 'json']) {
    it(`outputResult ${
      target.toLowerCase() === 'tlaplus' ? 'preserves target and prints stderr' : 'keeps JSON error output'
    } on earlier-stage failure`, () => {
      const dir = tempDir('quint-early-fail-')
      const output = join(dir, 'target.out')
      const previous = Buffer.from('existing bytes\n')
      writeFileSync(output, previous)
      const diagnostic = 'synthetic earlier-stage error'
      const failed: CLIProcedure<ProcedureStage> = left({
        msg: diagnostic,
        stage: {
          args: { target, out: output },
          stage: 'parsing',
          sourceCode: new Map(),
          errors: [],
        },
      })
      const rendered = renderFailure(failed)
      assert.strictEqual(rendered.stdout, '')
      if (target.toLowerCase() === 'tlaplus') {
        assert.include(rendered.stderr, diagnostic)
        assert.deepEqual(readFileSync(output), previous)
      } else {
        assert.strictEqual(rendered.stderr, '')
        assert.strictEqual(JSON.parse(readFileSync(output, 'utf8')).message, diagnostic)
      }
    })
  }
})

describe('actual malformed-input parser recovery output', () => {
  it('keeps stdout empty while retaining the original syntax diagnostic', () => {
    const write = process.stdout.write
    const stdout: string[] = []
    try {
      Object.assign(process.stdout, {
        write: (chunk: string | Uint8Array) => {
          stdout.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'))
          return true
        },
      })
      const parsed = parsePhase1fromText(newIdGenerator(), 'module broken { val x = }\n', 'broken.qnt')
      assert.isAtLeast(parsed.errors.length, 1)
      assert.strictEqual(parsed.errors[0].code, 'QNT000')
      assert.include(parsed.errors[0].message, "mismatched input '}'")
    } finally {
      Object.assign(process.stdout, { write })
    }
    assert.strictEqual(stdout.join(''), '')
  })
})
