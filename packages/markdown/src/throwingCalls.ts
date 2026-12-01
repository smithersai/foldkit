// Synchronous calls that throw when an invariant breaks are plain TypeScript, not VibeLang, as in
// foldkit's invariant.ts: plain synchronous VibeLang code that keeps the upstream behavior of
// throwing calls them here, so the exception and its stack keep their original shape.

import { Effect, Schema } from 'effect'
import type { SchemaAST } from 'effect'

/** `Schema.decodeUnknownSync(schema)(input, options)`: throws a `SchemaError` when `input` does not decode. */
export function decodeUnknownSync<S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
  input: unknown,
  options?: SchemaAST.ParseOptions,
): S['Type'] {
  return Schema.decodeUnknownSync(schema)(input, options)
}

/** `Schema.encodeSync(schema)(value, options)`: throws a `SchemaError` when `value` does not encode. */
export function encodeSync<S extends Schema.ConstraintEncoder<unknown>>(
  schema: S,
  value: S['Type'],
  options?: SchemaAST.ParseOptions,
): S['Encoded'] {
  return Schema.encodeSync(schema)(value, options)
}

/** `Effect.runSync(effect)`: throws when the Effect fails or does not complete synchronously. */
export function runSyncOrThrow<A, E>(effect: Effect.Effect<A, E>): A {
  return Effect.runSync(effect)
}

/** `JSON.stringify(value)`: throws a `TypeError` on a cycle or a `bigint`. */
export function stringifyJson(value: unknown): string {
  return JSON.stringify(value)
}
