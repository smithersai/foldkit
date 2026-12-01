// Synchronous calls that throw when an invariant breaks are plain TypeScript, not VibeLang, as in
// foldkit's invariant.ts: plain synchronous VibeLang code that keeps the upstream behavior of
// throwing calls them here, so the exception and its stack keep their original shape.

import { Array, Duration, Effect, Option, Schema } from 'effect'

/** `Schema.decodeSync(schema)(input)`: throws a `SchemaError` when `input` does not decode. */
export function decodeSync<S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
  input: S['Encoded'],
): S['Type'] {
  return Schema.decodeSync(schema)(input)
}

/** `Schema.decodeUnknownSync(schema)(input)`: throws a `SchemaError` when `input` does not decode. */
export function decodeUnknownSync<S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
  input: unknown,
): S['Type'] {
  return Schema.decodeUnknownSync(schema)(input)
}

/** `Duration.fromInputUnsafe(input)`: throws an `Error` when `input` is not a valid duration. */
export function durationFromInput(input: Duration.Input): Duration.Duration {
  return Duration.fromInputUnsafe(input)
}

/** `encodeURIComponent(value)`: throws a `URIError` on a lone surrogate. */
export function encodeUriComponent(value: string): string {
  return encodeURIComponent(value)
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

/** `value.repeat(count)`: throws a `RangeError` when `count` is negative or infinite. */
export function repeatString(value: string, count: number): string {
  return value.repeat(count)
}

/** `Effect.runSync(effect)`: throws when the Effect fails or does not complete synchronously. */
export function runSyncOrThrow<A, E>(effect: Effect.Effect<A, E>): A {
  return Effect.runSync(effect)
}

/** `JSON.stringify(value)`: throws a `TypeError` on a cycle or a `bigint`. */
export function stringifyJson(value: unknown): string {
  return JSON.stringify(value)
}

/** `value.toFixed(digits)`: throws a `RangeError` when `digits` is outside 0..100. */
export function toFixed(value: number, digits: number): string {
  return value.toFixed(digits)
}
