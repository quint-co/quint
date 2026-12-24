import { assert } from 'chai'
import { describe, it } from 'mocha'

import { parseJsonBig } from '../src/jsonHelper'

describe('parseJsonBig', () => {
  it('accepts the key constructor', () => {
    assert.deepEqual(parseJsonBig('{"states":[{"constructor":false}]}').states[0], { constructor: false })
  })

  it('rejects a key that contains __proto__, with its name', () => {
    assert.throws(
      () => parseJsonBig('{"states":[{"x__proto__":1}]}'),
      SyntaxError,
      'Quint does not support names that contain `__proto__`, rename `x__proto__`'
    )
  })

  it('keeps big integers exact', () => {
    const parsed = parseJsonBig('{"small":42,"big":9007199254740993}')

    assert.strictEqual(parsed.small, 42)
    assert.strictEqual(parsed.big.toString(), '9007199254740993')
  })
})
