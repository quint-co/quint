#!/usr/bin/env node
// A checker of the TLA+ checker standard that checks nothing. Run as
// `fake-checker.js <behavior> check <job-dir>`, it leaves in the job folder what a
// checker with that behavior would: `ok`, `capture` (saves the job), `echo` (the request
// and its input in another format, as an error), `sampled`, `timeout`, `stranger`,
// `violation`, `temporal`, `error` or `crash`. `wait` writes `unknown` once asked to stop.
const fs = require('fs')
const path = require('path')

const [behavior, , jobDir] = process.argv.slice(2)
const request = JSON.parse(fs.readFileSync(path.join(jobDir, 'request.json'), 'utf8'))
const config = fs.readFileSync(path.join(jobDir, request.config), 'utf8')
const write = result =>
  fs.writeFileSync(
    path.join(jobDir, 'result.json'),
    JSON.stringify({ protocol: '0.1', checker: { name: 'fake', version: '1.2.0' }, ...result })
  )

console.log(`fake checker: ${behavior} on ${request.module}`)
switch (behavior) {
  case 'capture':
    fs.cpSync(jobDir, path.join(__dirname, 'job'), { recursive: true })
    // fall through
  case 'ok':
    write({ status: 'ok', search: 'exhaustive', stats: { distinctStates: 2 } })
    break
  case 'echo':
    write({
      status: 'error',
      error: {
        kind: 'unsupported',
        message:
          JSON.stringify([request.requires, request.options]) +
          (request.input ? ` ${request.input.format}: ${fs.readFileSync(path.join(jobDir, request.input.file))}` : ''),
      },
    })
    break
  case 'sampled':
    write({ status: 'ok', search: 'sampled', warnings: ['the invariant is trivially true'] })
    break
  case 'timeout':
    write({ status: 'unknown', reason: 'timeout', stats: { distinctStates: 7 } })
    break
  case 'stranger':
    write({ status: 'ok', search: 'exhaustive', checker: { name: 'other', version: '9' } })
    break
  case 'wait':
    process.on('SIGTERM', () => {
      write({ status: 'unknown', reason: 'interrupted' })
      process.exit(0)
    })
    setInterval(() => {}, 1000)
    break
  case 'violation': {
    fs.mkdirSync(path.join(jobDir, 'traces'))
    fs.writeFileSync(
      path.join(jobDir, 'traces', 'violation1.itf.json'),
      JSON.stringify({
        '#meta': { format: 'ITF' },
        vars: ['x', 'a_pair'],
        states: [
          { '#meta': { index: 0 }, x: 0, a_pair: [0, 'a'] },
          { '#meta': { index: 1 }, x: { '#bigint': '1' }, a_pair: [1, 'b'] },
        ],
        loop: 0,
      })
    )
    write({
      status: 'violation',
      violations: [
        { kind: 'invariant', name: config.match(/^INVARIANT (\S+)$/m)[1], trace: 'traces/violation1.itf.json' },
      ],
    })
    break
  }
  case 'temporal': {
    fs.mkdirSync(path.join(jobDir, 'traces'))
    fs.writeFileSync(
      path.join(jobDir, 'traces', 'lasso.itf.json'),
      JSON.stringify({ vars: ['x'], states: [{ x: 0 }], loop: 0 })
    )
    write({
      status: 'violation',
      violations: [{ kind: 'temporal', name: 'q_temporalProps', trace: 'traces/lasso.itf.json' }],
    })
    break
  }
  case 'error':
    write({
      status: 'error',
      error: { kind: 'parse', message: 'unexpected token', location: { module: request.module, line: 3, column: 5 } },
    })
    break
  default:
    console.error('fake checker: out of memory')
    process.exit(1)
}
