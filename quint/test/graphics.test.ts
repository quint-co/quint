import { describe, it } from 'mocha'
import { assert } from 'chai'
import chalk from 'chalk'
import { buildDef, buildType } from './builders/ir'
import { format } from '../src/prettierimp'
import { prettyQuintDeclaration, prettyQuintType } from '../src/graphics'

describe('prettyQuintType', () => {
  it('pretty prints type applications', () => {
    const type = buildType('Pair[int, Box[str]]')

    const expected = `${chalk.blue('Pair')}[${chalk.yellow('int')}, ${chalk.blue('Box')}[${chalk.yellow('str')}]]`
    assert.deepEqual(format(80, 0, prettyQuintType(type)), expected)
  })
})

describe('prettyQuintDeclaration', () => {
  it('pretty prints a definition annotated with a type application', () => {
    const def = buildDef('pure def open(b: Box[int]): int = 1')

    const expected = `${chalk.magenta('pure def')} ${chalk.blue('open')}: (${chalk.blue('Box')}[${chalk.yellow(
      'int'
    )}]) => ${chalk.yellow('int')}`
    assert.deepEqual(format(80, 0, prettyQuintDeclaration(def, false)), expected)
  })
})
