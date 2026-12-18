import { assert } from 'chai'
import { afterEach, describe, it } from 'mocha'
import fs, {
  chmodSync,
  closeSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { Writable } from 'stream'
import { Buffer } from 'buffer'
import { setImmediate } from 'timers'
import JSONbig from 'json-bigint'
import BigNumber from 'bignumber.js'
import { replacer } from '../src/jsonHelper'
import { ProcedureStage } from '../src/cliCommands'
import {
  jsonStringOfOutputStage,
  outputJson,
  writeFileAtomically,
  writeJsonToFd,
  writeOutputToJson,
} from '../src/cliReporting'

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

describe('writing an output file atomically', () => {
  const failingStage: ProcedureStage = {
    args: {},
    stage: 'compiling',
    get modules(): never {
      throw new Error('test serializer failure')
    },
  }

  it('leaves an existing file unchanged and removes the temporary file when writing fails', () => {
    const dir = directory()
    const path = join(dir, 'out.json')
    writeFileSync(path, 'previous')
    assert.throws(() => writeOutputToJson(path, failingStage), /test serializer failure/)
    assert.equal(readFileSync(path, 'utf8'), 'previous')
    assert.deepEqual(readdirSync(dir), ['out.json'])
  })

  it('creates no file when writing a new file fails', () => {
    const dir = directory()
    assert.throws(() => writeOutputToJson(join(dir, 'out.json'), failingStage), /test serializer failure/)
    assert.deepEqual(readdirSync(dir), [])
  })

  it('replaces an existing file and leaves no temporary file', () => {
    const dir = directory()
    const path = join(dir, 'out.json')
    writeFileSync(path, 'previous, and longer than the new content')
    writeOutputToJson(path, { args: {}, stage: 'compiling' })
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { stage: 'compiling' })
    assert.deepEqual(readdirSync(dir), ['out.json'])
  })

  it('keeps the mode of the file it replaces', function () {
    if (process.platform === 'win32') this.skip()
    const path = join(directory(), 'out.tla')
    writeFileSync(path, 'previous')
    chmodSync(path, 0o640)
    writeFileAtomically(path, fd => writeFileSync(fd, 'next'))
    assert.equal(readFileSync(path, 'utf8'), 'next')
    assert.equal(statSync(path).mode & 0o777, 0o640)
  })

  it('writes the target of a symbolic link and keeps the link', function () {
    if (process.platform === 'win32') this.skip()
    const dir = directory()
    const target = join(dir, 'target.json')
    const link = join(dir, 'link.json')
    writeFileSync(target, 'previous')
    symlinkSync(target, link)
    writeFileAtomically(link, fd => writeFileSync(fd, 'next'))
    assert.isTrue(fs.lstatSync(link).isSymbolicLink())
    assert.equal(readFileSync(target, 'utf8'), 'next')
  })

  it('refuses to replace a file that is not writable', function () {
    // The superuser may write any file.
    if (process.platform === 'win32' || process.getuid?.() === 0) this.skip()
    const path = join(directory(), 'out.json')
    writeFileSync(path, 'previous')
    chmodSync(path, 0o444)
    assert.throws(() => writeFileAtomically(path, fd => writeFileSync(fd, 'next')), /EACCES/)
    assert.equal(readFileSync(path, 'utf8'), 'previous')
  })
})
