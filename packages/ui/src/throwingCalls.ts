// Synchronous calls that throw when an invariant breaks are plain TypeScript, not VibeLang, as in
// foldkit's invariant.ts: plain synchronous VibeLang code that keeps the upstream behavior of
// throwing calls them here, so the exception and its stack keep their original shape.

import { Duration, Schema } from 'effect'

/** `Duration.fromInputUnsafe(input)`: throws an `Error` when `input` is not a valid duration. */
export function durationFromInput(input: Duration.Input): Duration.Duration {
  return Duration.fromInputUnsafe(input)
}

/** `Schema.encodeSync(schema)(value)`: throws a `SchemaError` when `value` does not encode. */
export function encodeSync<S extends Schema.ConstraintEncoder<unknown>>(
  schema: S,
  value: S['Type'],
): S['Encoded'] {
  return Schema.encodeSync(schema)(value)
}

/** `value.toFixed(digits)`: throws a `RangeError` when `digits` is outside 0..100. */
export function toFixed(value: number, digits: number): string {
  return value.toFixed(digits)
}
