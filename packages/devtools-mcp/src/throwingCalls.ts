// Synchronous calls that throw when an invariant breaks are plain TypeScript, not VibeLang, as in
// foldkit's invariant.ts: plain synchronous VibeLang code that keeps the upstream behavior of
// throwing calls them here, so the exception and its stack keep their original shape.

import { Effect } from 'effect'

/** `Effect.runSync(effect)`: throws when the Effect fails or does not complete synchronously. */
export function runSyncOrThrow<A, E>(effect: Effect.Effect<A, E>): A {
  return Effect.runSync(effect)
}

/** `JSON.stringify(value, null, indent)`: throws a `TypeError` on a cycle or a `bigint`. */
export function stringifyJsonIndented(value: unknown, indent: number): string {
  return JSON.stringify(value, null, indent)
}
