import JSONbig from 'json-bigint'

import { QuintError } from './quintError'

// json-bigint builds objects without a prototype, so a `constructor` key is a
// plain field and can be preserved. Keys that contain `__proto__` stay refused
// by its default protoAction ('error'); `parseJsonBig` explains that refusal.
const jsonBig = JSONbig({ constructorAction: 'preserve' })
const jsonNativeBig = JSONbig({ constructorAction: 'preserve', useNativeBigInt: true })

/**
 * Parse JSON that may contain Quint names such as `constructor`.
 *
 * Number handling matches the default `JSONbig.parse`: integers longer than
 * 15 digits are bignumber.js values, shorter ones stay JavaScript numbers.
 * With `nativeBigInt`, those longer integers are `bigint`s instead.
 *
 * @throws SyntaxError if `text` is not JSON, or has a key that contains `__proto__`
 */
export function parseJsonBig(text: string, options: { nativeBigInt?: boolean } = {}): any {
  try {
    return (options.nativeBigInt ? jsonNativeBig : jsonBig).parse(text)
  } catch (e: any) {
    // json-bigint throws a plain object, which prints as `[object Object]`, not an Error
    if (e instanceof Error || e?.name !== 'SyntaxError') {
      throw e
    }
    if (e.message === 'Object contains forbidden prototype property') {
      const name = protoKey(text)
      throw new SyntaxError(
        'Quint does not support names that contain `__proto__`' + (name === undefined ? '' : `, rename \`${name}\``)
      )
    }
    throw new SyntaxError(`${e.message} at position ${e.at}`)
  }
}

/** A key of `text` that contains `__proto__`. `JSON.parse` keeps such keys as plain fields. */
function protoKey(text: string): string | undefined {
  let found: string | undefined
  try {
    JSON.parse(text, (key, value) => {
      found ??= key.includes('__proto__') ? key : undefined
      return value
    })
  } catch {
    // Not JSON: name no key
  }
  return found
}

// Preprocess troublesome types so they are represented in JSON.
//
// We need it particularly because, by default, serialization of Map and Set
// objects just produces an empty object
// (see https://stackoverflow.com/questions/46634449/json-stringify-of-object-of-map-return-empty)
//
// The approach here follows https://stackoverflow.com/a/56150320/1187277
export function replacer(_key: String, value: any): any {
  if (value instanceof Map) {
    // Represent Maps as JSON objects
    return Object.fromEntries(value)
  } else if (value instanceof Set) {
    // Represent Sets as JSON arrays
    return Array.from(value)
  } else {
    return value
  }
}

/**
 * Convert a QuintError parsed from the Rust evaluator's wire format into the
 * TS-internal shape: rename `#trace` to `trace` and convert each id to bigint.
 *
 * Rust serializes the trace field as `#trace` so it cannot collide with user
 * record fields named `trace` in the simulator output.
 */
export function reviveQuintError(err: any): QuintError {
  const { ['#trace']: trace, ...rest } = err
  if (Array.isArray(trace)) {
    return { ...rest, trace: trace.map((v: any) => BigInt(v)) }
  }
  return rest
}
