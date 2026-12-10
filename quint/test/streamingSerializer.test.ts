import { assert } from 'chai'
import { afterEach, describe, it } from 'mocha'
import fs, { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { Writable } from 'stream'
import { Buffer } from 'buffer'
import { setImmediate } from 'timers'
import JSONbig from 'json-bigint'
import BigNumber from 'bignumber.js'
import { replacer } from '../src/jsonHelper'
import { ProcedureStage } from '../src/cliCommands'
import { jsonStringOfOutputStage, outputJson, writeJsonToFd, writeOutputToJson } from '../src/cliReporting'

const directories: string[] = []
const writeSync = fs.writeSync
const close = fs.closeSync
function directory(): string {
  const path = mkdtempSync(join(tmpdir(), 'quint-serializer-test-'))
  directories.push(path)
  return path
}
afterEach(() => {
  Object.assign(fs, { writeSync, closeSync: close })
  directories.splice(0).forEach(path => rmSync(path, { recursive: true, force: true }))
})

describe('streaming serializer without compiler/model execution', () => {
  it('matches JSONbig/replacer bytes for bigint, Maps, Sets, omissions, toJSON and Unicode', () => {
    const shared = { name: 'shared', expr: [1n, 9007199254740993n] }
    const sparseArray = [undefined, () => 0, Symbol('x'), undefined, null]
    delete sparseArray[3]
    const values = [
      {
        maps: new Map([
          [1n, shared],
          [2n, shared],
        ]),
        sets: new Set([3n, undefined]),
        shared,
      },
      {
        nan: NaN,
        infinity: Infinity,
        negativeZero: -0,
        omitted: undefined,
        fn: () => 0,
        symbol: Symbol('x'),
        array: sparseArray,
        boxed: new Number(7),
        date: new Date(0),
      },
      {
        toJSON(key: string | number) {
          return { key, n: new BigNumber('900719925474099312345') }
        },
      },
      { text: Array.from({ length: 65536 }, (_, i) => String.fromCharCode(i)).join('') + '😀'.repeat(40000) },
      { ['a'.repeat(16383) + '😀']: 'x'.repeat(16383) + '😀' + '\u2028\u007f\u00ad\n\\"' },
    ]
    for (const [i, value] of values.entries()) {
      const path = join(directory(), `${i}.json`)
      const fd = openSync(path, 'w')
      try {
        writeJsonToFd(fd, value)
      } finally {
        closeSync(fd)
      }
      const expected = JSONbig.stringify(value, replacer)
      assert.deepEqual(readFileSync(path), Buffer.from(expected))
      assert.strictEqual(jsonStringOfOutputStage(value), expected)
    }
  })

  it('handles short descriptor writes without losing bytes', () => {
    let calls = 0
    Object.assign(fs, {
      writeSync: (fd: number, buffer: Buffer, offset: number, length: number) => {
        calls++
        return writeSync(fd, buffer, offset, Math.min(length, 7))
      },
    })
    const path = join(directory(), 'short.json')
    const value = { text: '😀'.repeat(1000), integer: 9007199254740993n }
    const fd = openSync(path, 'w')
    try {
      writeJsonToFd(fd, value)
    } finally {
      closeSync(fd)
    }
    assert.isAbove(calls, 1)
    assert.deepEqual(readFileSync(path), Buffer.from(JSONbig.stringify(value, replacer)))
  })

  it('observes Writable backpressure without ending the destination', async () => {
    const stage: ProcedureStage = { args: {}, stage: 'compiling', modules: [], message: '😀'.repeat(60000) }
    const chunks: Buffer[] = []
    const stream = new Writable({
      highWaterMark: 1,
      write(chunk: Buffer, _encoding, callback) {
        chunks.push(Buffer.from(chunk))
        setImmediate(callback)
      },
    })
    await outputJson(stage, stream)
    assert.isAbove(chunks.length, 1)
    assert.deepEqual(Buffer.concat(chunks), Buffer.from(outputJson(stage)))
    assert.isFalse(stream.writableEnded)
    stream.end()
  })

  it('closes an output descriptor when serialization throws', () => {
    let closed: number | undefined
    Object.assign(fs, {
      closeSync: (fd: number) => {
        closed = fd
        close(fd)
      },
    })
    const stage: ProcedureStage = {
      args: {},
      stage: 'compiling',
      get modules(): never {
        throw new Error('test serializer failure')
      },
    }
    assert.throws(() => writeOutputToJson(join(directory(), 'failure.json'), stage), /test serializer failure/)
    assert.isNumber(closed)
    if (closed === undefined) throw new Error('output descriptor was not closed')
    const fd = closed
    assert.throws(() => fs.fstatSync(fd), /EBADF/)
  })
})
