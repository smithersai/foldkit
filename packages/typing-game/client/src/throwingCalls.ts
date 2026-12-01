// Synchronous calls that throw when an invariant breaks are plain TypeScript, not VibeLang, as in
// foldkit's invariant.ts: plain synchronous VibeLang code that keeps the upstream behavior of
// throwing calls them here, so the exception and its stack keep their original shape.

import { Array } from 'effect'

/** `Array.getUnsafe(array, index)`: throws an `Error` when `index` is out of bounds. */
export function getUnsafe<A>(array: ReadonlyArray<A>, index: number): A {
  return Array.getUnsafe(array, index)
}

/** `value.toFixed(digits)`: throws a `RangeError` when `digits` is outside 0..100. */
export function toFixed(value: number, digits: number): string {
  return value.toFixed(digits)
}
