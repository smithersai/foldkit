// Synchronous calls that throw when an invariant breaks are plain TypeScript, not VibeLang, as in
// foldkit's invariant.ts: plain synchronous VibeLang code that keeps the upstream behavior of
// throwing calls them here, so the exception and its stack keep their original shape.

import { DateTime } from 'effect'

/** `encodeURIComponent(value)`: throws a `URIError` on a lone surrogate. */
export function encodeUriComponent(value: string): string {
  return encodeURIComponent(value)
}

/** `DateTime.makeUnsafe(input)`: throws an `IllegalArgumentError` when `input` is not a valid date. */
export function makeDateTime<A extends DateTime.DateTime.Input>(
  input: A,
): DateTime.DateTime.PreserveZone<A> {
  return DateTime.makeUnsafe(input)
}
