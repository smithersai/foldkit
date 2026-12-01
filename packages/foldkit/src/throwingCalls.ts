// Synchronous calls that throw when an invariant breaks are plain TypeScript, not VibeLang, as in
// invariant.ts: plain synchronous VibeLang code that keeps the upstream behavior of throwing calls
// them here, so the exception and its stack keep their original shape. Each throws whatever the
// wrapped call throws; Effect code wraps them in Effect.try or uses the Effect-returning codecs.
import { Array, Effect, Option, Schema } from 'effect'

/** `Schema.decodeSync(schema)(input)`: throws a `SchemaError` when `input` does not decode. */
export function decodeSync<S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
  input: S['Encoded'],
): S['Type'] {
  return Schema.decodeSync(schema)(input)
}

/** `Schema.encodeSync(schema)(value)`: throws a `SchemaError` when `value` does not encode. */
export function encodeSync<S extends Schema.ConstraintEncoder<unknown>>(
  schema: S,
  value: S['Type'],
): S['Encoded'] {
  return Schema.encodeSync(schema)(value)
}

/** `Schema.encodeUnknownSync(schema)(value)`: throws a `SchemaError` when `value` does not encode. */
export function encodeUnknownSync<S extends Schema.ConstraintEncoder<unknown>>(
  schema: S,
  value: unknown,
): S['Encoded'] {
  return Schema.encodeUnknownSync(schema)(value)
}

/** `Option.getOrThrow(option)`: throws an `Error` on `None`. */
export function getOrThrow<A>(option: Option.Option<A>): A {
  return Option.getOrThrow(option)
}

/** `Option.getOrThrowWith(option, onNone)`: throws `onNone()` on `None`. */
export function getOrThrowWith<A>(
  option: Option.Option<A>,
  onNone: () => unknown,
): A {
  return Option.getOrThrowWith(option, onNone)
}

/** `Array.getUnsafe(array, index)`: throws an `Error` when `index` is out of bounds. */
export function getUnsafe<A>(array: ReadonlyArray<A>, index: number): A {
  return Array.getUnsafe(array, index)
}

/** `JSON.stringify(value)`: throws a `TypeError` on a cycle or a `bigint`. */
export function stringifyJson(value: unknown): string {
  return JSON.stringify(value)
}

/** `value.toFixed(digits)`: throws a `RangeError` when `digits` is outside 0..100. */
export function toFixed(value: number, digits: number): string {
  return value.toFixed(digits)
}

/** `Effect.runSync(effect)`: throws when the Effect fails or does not complete synchronously. */
export function runSyncOrThrow<A, E>(effect: Effect.Effect<A, E>): A {
  return Effect.runSync(effect)
}
